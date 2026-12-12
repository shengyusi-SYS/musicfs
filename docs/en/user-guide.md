# Use MusicFS

[简体中文](../user-guide.md)

Connect a source, browse its music, then use it with your favorite player.

## Open MusicFS

Extract the complete desktop package. Open `MusicFS.exe` on Windows or run `musicfs` on Linux. The browser opens management and signs you in. Available packages are listed on the download page.

Closing the browser leaves the service and mounts running. Double-click the Windows tray icon or run MusicFS again to reopen management. By default, manual launches open the page and login startup stays quiet. Change these in **Settings → Startup & mounts**.

Use [remote mode](headless.md) for a NAS, server or SSH session. The language button switches between English and Simplified Chinese without clearing your current input.

For Cloudflare hosting, open your deployed HTTPS address and enter the admin token you set during deployment. See [cloud access](worker.md#access-and-credentials) for addresses, credentials and recovery.

## Sign in and manage from a phone

Create a management account in **Settings → Login account** when you need password sign-in. **Remember me** keeps you signed in for 30 days. After a password change, sign in again on other browsers. Signing out ends your current browser session and leaves music and mounts running.

To manage the desktop app from a phone, connect to the same network, allow **LAN devices** in **Settings → Management page access** and save. Select **Mobile access** on the same page and scan the code. If the machine has several addresses, choose one your phone can reach. Refresh the QR code for another sign-in. For cloud hosting, open the deployed HTTPS address on your phone and sign in.

## Add a music source

1. On your first visit to **Library**, select a music source. The desktop app installs the bundled plugin as needed. For another account, click **Add source** beside **Music sources** in the sidebar.
2. Check the display name and choose settings such as audio quality. For QQ Music, choose the QQ or WeChat sign-in method that holds your music.
3. Select **Add & sign in** and scan the QR code or follow the other sign-in steps. The source opens automatically. For plugins that need no sign-in, choose **Add source**.

**On a Worker or for other plugins**, choose **Install plugin** on the source picker. Drop in a plugin ZIP, or paste its link under **Download URL** and click **Continue**. Check the name and version, select **Install and add source**, then follow step 2 above. [Worker example plugins](worker.md#access-and-credentials)

Each source can have its own account and quality settings. Select a source to change its **Settings**. Use **…** to sign in, sign out or delete that source. Signing out keeps its settings and folders.

## Browse and arrange

The sidebar groups the original contents of each account under **Music sources**. **Player folders → All music** shows what mounted drives and WebDAV clients see, initially grouped by source. Rearranging these folders leaves the original playlists intact.

Click the arrow to expand a folder or its name to browse it. You can view folders as a list or grid. Returning to a recent folder restores your search, selection, page and scroll position.

Search filters the current folder. When a source provides track details, switch between **Tracks** and **Filenames** and search by title, artist or album. Tracks without details show their filenames.

**Everyday edits** save automatically. Undo and redo are at the top.

- Click **+** beside a playlist or album to choose or create a destination, or drag it into a player folder in the sidebar.
- Use a folder's **…** menu to rename, move, reorder or remove it. Drop in the middle of a folder to move inside it, or at the top or bottom edge to reorder.
- To restore the default layout, choose **Arrange automatically by source** from the **…** menu beside **Player folders**.

**For larger changes**, click **Organize**.

1. Open or create a destination on the right. Choose a source on the left and find the playlists or albums to add.
2. Click **+** or select several items and add them together. You can also drag the selection to the right. On a phone, switch between the source and destination at the top.
3. Click **Done** to apply all changes to the player folders or **Cancel** to discard them. Afterward, one **Undo** reverses the whole batch.

Select **Connect a player** to set up WebDAV. On desktop you can also mount a drive.

## Use a local player

Open **Connect → Disk mounts → Add mount**. The page names the machine where the mount will appear.

Windows can assign a drive letter automatically; install WinFsp from the prompt on first use. On Linux, prepare FUSE and choose an empty directory. See [desktop details](desktop.md) for platform setup.

Add the resulting drive or folder to your player or library scanner. You can also copy songs from it to a local folder.

Each mount has its own auto-mount switch. **Unmount** stops this session and **Mount** reconnects it. Use the **…** menu to adjust the cache or choose **Remove mount and cache** to delete the saved connection and its cache. Background restoration and retries are available in **Settings → Startup & mounts**.

To mount a remote MusicFS or another WebDAV server, choose **Other WebDAV** and enter its address and credentials.

## Connect a WebDAV player

Open **Connect → WebDAV players** and choose how to connect.

- **Scan to import** lets compatible players scan the QR code or import the full URL. Both contain the username and password in plain text. If the desktop service is local-only, allow **LAN devices** and save from the same dialog.
- For **manual entry** on another device, first allow **LAN devices** in the desktop app's **Access settings** and save. Choose a reachable address, select **Show credentials**, then copy the URL, username and password into your player.

Use **Show credentials → Edit credentials** to change your WebDAV login, then update your players. Management can stay local. The two services have separate access settings and ports.

OpenList, scanning and download workflows are covered in [player connections](clients.md). Windows Explorer mapping uses the app's local HTTPS connection setup; see [desktop details](desktop.md#windows-explorer-mapping).

## Update music and manage caches

Choose a source and **Refresh** for all its contents, or choose a folder to update that folder. Existing contents remain available during refresh.

In a source or folder's **Settings → Automatic updates**, choose a daily time, weekdays or an interval, and select the scope. Manage rules together from the main **Settings → Automatic updates** page. The background service continues after the browser closes.

To fetch covers, lyrics and other music information again, use **Refresh music metadata** from the song folder's **…** menu. Normal refresh reuses available metadata.

| Where | What it controls |
|---|---|
| Mount menu → Cache settings | Folder cache and this mount's audio-fragment cache |
| WebDAV players → WebDAV read cache | Shared fragments for direct desktop WebDAV clients |
| Source settings | Metadata retention offered by that plugin |

Local mount listings default to one year; remote listings to one month. Local content changes refresh the affected mount listing. Audio fragments and example-plugin metadata default to one year, subject to capacity limits. Existing custom retention choices are preserved on upgrade.

A capacity of 0 stops new audio caching; an age of 0 disables age-based eviction. Changing or clearing an active mount's cache remounts it normally. Changing metadata retention affects future fetches; use the metadata refresh action when you want new data now. Download or copy complete files for offline use.

## Customize filenames

Open a source or folder's **Settings → File naming**, choose a custom template and preview a pattern such as `{{title}} - {{artist}}`. Field buttons insert supported metadata; MusicFS appends the extension.

Apply the preview when it looks right. A folder can inherit its source's policy or use its own. Changing paths can make players scan them again; omitting the playlist index reduces renames when songs are inserted or removed.

## Update and back up

On **Plugins**, check versions or add a source. Choose **… → Update plugin** next to a plugin and select a ZIP or enter a download URL. Removed plugins have a **Reinstall** button.

For the desktop app, quit normally, extract the complete new version and launch it. Keep the same `--data` directory if you use one. Upgrade MusicFS first when a plugin requires a newer API.

For data locations and backups, see [desktop details](desktop.md#data-backups-and-help). For cloud hosting, see [Worker deployment](worker.md). To create a source plugin, use the [author guide](plugin-authoring.md).
