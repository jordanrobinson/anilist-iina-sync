# AniList Sync for IINA

A small IINA plugin that watches what you're playing and pushes your
progress to AniList automatically.

## 1. Enable IINA's plugin system

Should be on by default but if it isn't:

```sh
defaults write com.colliderli.iina iinaEnablePluginSystem true
```

Restart IINA if it was open.

## 2. Install the plugin

To get the package, you can just run the ./build.sh or download from releases.

Then to install, you can just double click the package as long as IINA is set to be associated with that filetype.

## 3. Get an AniList access token

1. While logged into AniList in your browser, visit:

   ```
   https://anilist.co/api/v2/oauth/authorize?client_id=1549&response_type=token
   ```

2. Click "Approve" — you'll be redirected to a URL containing
   `access_token=...`
3. Copy everything after `access_token=`
4. In IINA → Settings → Plugins → AniList Sync → Preferences, paste it into
   the "AniList access token" field.

The token lasts a year, after which you'll need to repeat this once.

## 4. Watch something

Play an episode as normal. Once you're past the sync threshold (85% of the
episode by default), the plugin will look the show up on AniList, check
your existing progress, and push an update if this episode is new. You'll
see a brief on-screen confirmation when it syncs.

Check IINA's Log Viewer (Window → Log Viewer) and filter to this plugin's
subsystem if you want to see what it's doing.

## Notes

- Title matching is a simple AniList search on the parsed title
- The plugin only ever *increases* progress — if you rewatch an earlier
  episode, it won't overwrite later progress.
- It marks the entry COMPLETED automatically once you reach the final
  episode (based on AniList's episode count for the series), otherwise
  CURRENT.
- Results are cached in plugin preferences to avoid hitting AniList's API
  more than necessary.
