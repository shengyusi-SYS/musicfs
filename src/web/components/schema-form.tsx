import { t, currentLanguage, localizedSchema, pluginText, messageText } from '../i18n';
import { Fragment, useEffect, useMemo, useRef } from 'react';
import { Button } from 'antd';
import { generateForm, Templates } from '@rjsf/antd';
import { customizeValidator } from '@rjsf/validator-ajv8';
import localizeZh from 'ajv-i18n/localize/zh';
import localizeEn from 'ajv-i18n/localize/en';
import { replaceStringParameters, type ErrorSchema, type ObjectFieldTemplateProps, type RJSFSchema, type UiSchema } from '@rjsf/utils';
import type { Configuration, Json } from '@musicfs/plugin-api';
import { ApiError } from '../api';

const JsonForm = generateForm<unknown>();
const AntObject = Templates.ObjectFieldTemplate!;

/** During setup keep required inputs and explicit choices in sight. The same RJSF form
 * owns the remaining defaults, so opening the disclosure never resets field values. */
function SetupFields(props: ObjectFieldTemplateProps<unknown>) {
  const details = useRef<HTMLDetailsElement>(null);
  const { schema, properties, errorSchema } = props;
  const secondary = properties.filter(({ name, hidden }) => {
    const field = schema.properties?.[name];
    return !hidden && !schema.required?.includes(name) && field && typeof field !== 'boolean'
      && field.default !== undefined && !field.enum && !field.oneOf && !field.anyOf;
  });
  const invalid = secondary.some(({ name }) => errorSchema && Object.hasOwn(errorSchema, name));
  useEffect(() => { if (invalid && details.current) details.current.open = true; }, [invalid, errorSchema]);
  if (!secondary.length) return <AntObject {...props} />;
  return <>
    <AntObject {...props} properties={properties.filter(item => !secondary.includes(item))} />
    <details ref={details} className="source-advanced">
      <summary>{t("更多设置")}</summary>
      {secondary.map(item => <Fragment key={item.name}>{item.content}</Fragment>)}
    </details>
  </>;
}

/** Translate the finite public hints here; RJSF-specific options never enter a plugin. */
export default function SchemaForm({ configuration, value, pending, error, onSubmit, compact, submitLabel = t("保存配置") }: {
  configuration: Configuration; value: Json; pending: boolean; error: Error | null; onSubmit: (config: Json) => void; submitLabel?: string; compact?: boolean;
}) {
  const language = currentLanguage();
  const validator = useMemo(() => customizeValidator<unknown>({}, language === 'en' ? localizeEn : localizeZh), [language]);
  const schema = useMemo(() => localizedSchema(configuration.schema, key => pluginText(configuration, key)) as RJSFSchema, [configuration, language]);
  const ui = useMemo(() => {
    const hints: UiSchema<unknown> = Object.create(null) as UiSchema<unknown>;
    if (compact) hints['ui:ObjectFieldTemplate'] = SetupFields;
    if (configuration.ui?.order) hints['ui:order'] = [...configuration.ui.order, '*'];
    for (const [field, widget] of Object.entries(configuration.ui?.widgets ?? {})) {
      const path = field.startsWith('/') ? field.slice(1).split('/').map(item => item.replace(/~1/g, '/').replace(/~0/g, '~')) : [field];
      let target = hints;
      for (const part of path) {
        if (!Object.hasOwn(target, part)) Object.defineProperty(target, part, { value: Object.create(null), enumerable: true });
        target = target[part] as UiSchema<unknown>;
      }
      if (widget === 'uri') target['ui:widget'] = 'uri';
      else target['ui:widget'] = widget;
    }
    return hints;
  }, [configuration, compact]);
  const extraErrors = useMemo(() => {
    // ErrorSchema<Json> expands the recursive JSON union indefinitely in TypeScript.
    const errors: ErrorSchema = Object.create(null) as ErrorSchema;
    if (!(error instanceof ApiError)) return errors;
    for (const field of error.fault?.fields ?? []) {
      let target: Record<string, unknown> = errors;
      const parts = field.path.startsWith('/') ? field.path.slice(1).split('/').map(item => item.replace(/~1/g, '/').replace(/~0/g, '~')) : [field.path];
      for (const part of parts.filter(Boolean)) {
        if (!Object.hasOwn(target, part)) Object.defineProperty(target, part, { value: Object.create(null), enumerable: true });
        target = target[part] as Record<string, unknown>;
      }
      target.__errors = [...(target.__errors as string[] | undefined ?? []), messageText(field)];
    }
    return errors;
  }, [error, language]);
  return <JsonForm schema={schema} uiSchema={ui} validator={validator} formData={value} noHtml5Validate={!!compact}
    translateString={(key, params) => replaceStringParameters(t(key), params)}
    templates={{ DescriptionFieldTemplate: ({ id, description }) => description ? <details id={id} className="field-description"><summary>{t("说明")}</summary><div>{description}</div></details> : null }}
    disabled={pending} extraErrors={extraErrors} extraErrorsBlockSubmit={false} omitExtraData={false} showErrorList={false}
    onSubmit={({ formData }) => onSubmit((formData ?? null) as Json)}>
    <Button type="primary" htmlType="submit" loading={pending}>{submitLabel}</Button>
  </JsonForm>;
}
