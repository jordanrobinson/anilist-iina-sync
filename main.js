const { core, event, http, preferences, console } = iina;

const ANILIST_API = "https://graphql.anilist.co";

// In-memory state, reset whenever a new file is loaded.
let currentMedia = null; // { id, episodes, title: {romaji, english}, episode }
let syncedThisFile = false;
let viewer = null; // { id, name } - fetched once per IINA session
let pollTimer = null;
const processedEpisodes = new Set(); // "mediaId:episode" already pushed this session

function getToken() {
  return preferences.get("accessToken");
}

function cleanTitle(raw) {
  return raw
    .replace(/[._]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[-_.\s]+$/, "")
    .trim();
}

// Files like "...11.5 [BD 720p]..." are specials/OVAs, not a real episode
// number. AniList progress is an integer, and silently truncating 11.5 to
// 11 risks colliding with the real episode 11
// so for now we just drop them
function isFractionalEpisode(name) {
  return /(?:^|[\s_-])\d{1,4}\.\d+(?:[\s_)\].]|$)/.test(name);
}

// "[Group] Show Name - 01 [1080p].mkv" or "(Group)Show_Name_-_02_(tag).mkv"
// Handles both [..] and (..) group tags, and both space- and
// underscore-separated titles.
function tryBracketFansub(name) {
  const m = name.match(/^(?:\[[^\]]+\]|\([^)]+\))[\s_]*(.+?)[\s_]*-[\s_]*(\d{1,4})(?:v\d+)?(?!\d)/);
  if (!m) return null;
  const rawTitle = m[1].replace(/_/g, " ").trim();
  if (!rawTitle) return null;
  return { rawTitle, season: null, episode: parseInt(m[2], 10) };
}

// "...Title.With.Dots.S01E01.1080p...-GROUP.mkv" (scene/WEB-DL release style),
// also matches "Title - S01E01 - Episode Name.mkv"
function trySceneRelease(name) {
  const m = name.match(/S(\d{1,2})E(\d{1,4})/i);
  if (!m) return null;
  const rawTitle = cleanTitle(name.slice(0, m.index));
  if (!rawTitle) return null;
  return { rawTitle, season: parseInt(m[1], 10), episode: parseInt(m[2], 10) };
}

// "Show Name - 05.mkv" or "Show Name - 05 - Episode Title.mkv" (no brackets, no S0xE0x)
function tryHyphenStyle(name) {
  const m = name.match(/^(.+?)\s-\s(\d{1,4})(?:v\d+)?(?!\d)/);
  if (!m) return null;
  const rawTitle = m[1].trim();
  if (!rawTitle) return null;
  return { rawTitle, season: null, episode: parseInt(m[2], 10) };
}

// "Welcome_to_the_NHK_01_(DVD_480p)_(Oyasumi).mkv" - underscores throughout,
// no hyphen separator and no leading group tag at all.
function tryUnderscoreStyle(name) {
  const m = name.match(/^([^[\]()]+?)_(\d{1,4})(?:v\d+)?(?!\d)/);
  if (!m) return null;
  const rawTitle = cleanTitle(m[1]);
  if (!rawTitle) return null;
  return { rawTitle, season: null, episode: parseInt(m[2], 10) };
}

function extractEpisodeInfo(name) {
  if (isFractionalEpisode(name)) {
    console.log("AniList Sync: looks like a special/OVA (fractional episode number), skipping");
    return null;
  }
  return (
    tryBracketFansub(name) || trySceneRelease(name) || tryHyphenStyle(name) || tryUnderscoreStyle(name) || null
  );
}

function titleCandidates(rawTitle) {
  const candidates = [];
  const stripped = rawTitle.match(/^\d{1,4}\s+(\S{2,20})\s+(.+)$/);
  if (stripped) {
    candidates.push(stripped[2].trim());
  }
  candidates.push(rawTitle);
  return Array.from(new Set(candidates)).filter(Boolean);
}

// --- Manual overrides -----------------------------------------------------
// Format (one preference field, ";"-separated): "keyword=anilistId; keyword2=anilistId2"
// If the filename contains `keyword` (case-insensitive), the plugin skips
// title search entirely and uses the given AniList ID directly.
function getManualOverrides() {
  const raw = preferences.get("manualOverrides") || "";
  return raw
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((pair) => {
      const idx = pair.indexOf("=");
      if (idx === -1) return null;
      const keyword = pair.slice(0, idx).trim().toLowerCase();
      const id = parseInt(pair.slice(idx + 1).trim(), 10);
      if (!keyword || Number.isNaN(id)) return null;
      return { keyword, id };
    })
    .filter(Boolean);
}

function findOverride(filename) {
  const lower = filename.toLowerCase();
  return getManualOverrides().find((o) => lower.includes(o.keyword)) || null;
}

async function getMediaById(id) {
  const cacheKey = "cache:id:" + id;
  const cached = preferences.get(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {
      // fall through and re-fetch
    }
  }
  const data = await anilistRequest(
    `query ($id: Int) {
      Media(id: $id, type: ANIME) {
        id
        episodes
        title { romaji english }
      }
    }`,
    { id }
  );
  if (!data || !data.Media) return null;
  preferences.set(cacheKey, JSON.stringify(data.Media));
  preferences.sync();
  return data.Media;
}

async function anilistRequest(query, variables) {
  const token = getToken();
  const res = await http.post(ANILIST_API, {
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: "Bearer " + token,
    },
    data: { query, variables: variables || {} },
  });

  let body = res.data;
  if (!body && res.text) {
    try {
      body = JSON.parse(res.text);
    } catch (e) {
      body = null;
    }
  }

  if (res.statusCode !== 200 || !body || body.errors) {
    const reason = body && body.errors ? JSON.stringify(body.errors) : res.text;
    console.log("AniList Sync: request failed - " + reason);
    return null;
  }
  return body.data;
}

async function fetchViewer() {
  const data = await anilistRequest(`query { Viewer { id name } }`);
  return data ? data.Viewer : null;
}

async function searchAniList(title) {
  const cacheKey = "cache:" + title.toLowerCase();
  const cached = preferences.get(cacheKey);
  if (cached) {
    try {
      return JSON.parse(cached);
    } catch (e) {
      // fall through and re-fetch
    }
  }

  const data = await anilistRequest(
    `query ($search: String) {
      Media(search: $search, type: ANIME) {
        id
        episodes
        title { romaji english }
      }
    }`,
    { search: title }
  );

  if (!data || !data.Media) {
    console.log("AniList Sync: no match found for \"" + title + "\"");
    return null;
  }

  preferences.set(cacheKey, JSON.stringify(data.Media));
  preferences.sync();
  return data.Media;
}

async function getExistingProgress(mediaId, userId) {
  const data = await anilistRequest(
    `query ($mediaId: Int, $userId: Int) {
      MediaList(mediaId: $mediaId, userId: $userId) {
        progress
      }
    }`,
    { mediaId, userId }
  );
  return data && data.MediaList ? data.MediaList.progress : 0;
}

async function pushProgress(mediaId, episode, totalEpisodes) {
  const status = totalEpisodes && episode >= totalEpisodes ? "COMPLETED" : "CURRENT";
  const data = await anilistRequest(
    `mutation ($mediaId: Int, $progress: Int, $status: MediaListStatus) {
      SaveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status) {
        id
        progress
        status
      }
    }`,
    { mediaId, progress: episode, status }
  );
  return !!data;
}

function displayTitle(media) {
  return (media.title && (media.title.english || media.title.romaji)) || "Unknown title";
}

async function checkProgress() {
  if (!currentMedia || syncedThisFile) return;
  if (core.status.idle || core.status.duration <= 0) return;

  const thresholdPct = preferences.get("syncThreshold") || 85;
  const minSeconds = preferences.get("minEpisodeSeconds") || 120;

  if (core.status.duration < minSeconds) return; // likely a preview/NC, skip
  const ratio = core.status.position / core.status.duration;
  if (ratio < thresholdPct / 100) return;

  syncedThisFile = true; // don't re-trigger repeatedly for this file

  const token = getToken();
  if (!token) {
    console.log("AniList Sync: no access token set in plugin preferences, skipping");
    return;
  }

  if (!viewer) {
    viewer = await fetchViewer();
  }
  if (!viewer) {
    console.log("AniList Sync: could not authenticate with AniList - check your token");
    return;
  }

  const key = currentMedia.id + ":" + currentMedia.episode;
  if (processedEpisodes.has(key)) return;

  const existingProgress = await getExistingProgress(currentMedia.id, viewer.id);
  if (currentMedia.episode <= existingProgress) {
    // already recorded (or this looks like a rewatch of an old episode) - skip
    processedEpisodes.add(key);
    return;
  }

  const ok = await pushProgress(currentMedia.id, currentMedia.episode, currentMedia.episodes);
  if (ok) {
    processedEpisodes.add(key);
    core.osd(`AniList: ${displayTitle(currentMedia)} — Episode ${currentMedia.episode} synced`);
  } else {
    console.log("AniList Sync: failed to push progress update");
  }
}

function resolveMediaForFile(name, info) {
  const override = findOverride(name);
  if (override) {
    console.log(`AniList Sync: filename matched manual override "${override.keyword}" -> AniList ID ${override.id}`);
    return getMediaById(override.id);
  }
  return (async () => {
    for (const candidate of titleCandidates(info.rawTitle)) {
      console.log(`AniList Sync: trying title "${candidate}"...`);
      const media = await searchAniList(candidate);
      if (media) {
        console.log(`AniList Sync: matched "${candidate}" -> ${displayTitle(media)} (AniList #${media.id})`);
        return media;
      }
    }
    console.log("AniList Sync: no AniList match found for any candidate title - consider adding a manual override");
    return null;
  })();
}

async function handleFileLoaded(url) {
  syncedThisFile = false;
  currentMedia = null;

  let name = decodeURIComponent(url.split("/").pop() || "");
  name = name.replace(/\.[^.]+$/, ""); // strip extension

  const info = extractEpisodeInfo(name);
  if (!info) {
    console.log("AniList Sync: couldn't determine an episode number from this filename");
    return;
  }

  console.log(
    `AniList Sync: detected episode ${info.episode}${info.season ? ` (season ${info.season})` : ""}, resolving series...`
  );

  const media = await resolveMediaForFile(name, info);
  if (!media) return;
  currentMedia = Object.assign({}, media, { episode: info.episode });
}

// Real startup only happens in IINA itself, never when this file is
// `require()`-d by the test suite (see tests/iina-mock.js).
function init() {
  event.on("iina.file-loaded", handleFileLoaded);
  pollTimer = setInterval(checkProgress, 10000);
}

if (typeof globalThis === "undefined" || !globalThis.__ANILIST_SYNC_TEST__) {
  init();
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    tryBracketFansub,
    trySceneRelease,
    tryHyphenStyle,
    tryUnderscoreStyle,
    isFractionalEpisode,
    extractEpisodeInfo,
    titleCandidates,
    getManualOverrides,
    findOverride,
    getMediaById,
    searchAniList,
    getExistingProgress,
    pushProgress,
    fetchViewer,
    displayTitle,
    resolveMediaForFile,
    handleFileLoaded,
    checkProgress,
    init,
    // expose internal state for assertions; tests should treat as read-only
    _state: () => ({ currentMedia, syncedThisFile, viewer, processedEpisodes }),
    _resetState: () => {
      currentMedia = null;
      syncedThisFile = false;
      viewer = null;
      processedEpisodes.clear();
    },
  };
}
