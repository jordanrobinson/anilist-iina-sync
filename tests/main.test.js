const test = require("node:test");
const assert = require("node:assert/strict");
const { createMockIina, loadPlugin } = require("./iina-mock");

// Objects returned from main.js are created inside a separate VM realm, so
// they don't share Object.prototype with this file - deepStrictEqual would
// otherwise fail on structurally-identical objects. Round-tripping through
// JSON normalises them back into this realm's plain objects.
const clone = (x) => JSON.parse(JSON.stringify(x));

function setup(httpHandler) {
  const env = createMockIina();
  if (httpHandler) env.setHttpHandler(httpHandler);
  const plugin = loadPlugin(env);
  return { env, plugin };
}

function mediaResponse(overrides = {}) {
  return Object.assign(
    { id: 1, episodes: 12, title: { romaji: "Test Show", english: null } },
    overrides
  );
}

// --- extractEpisodeInfo ----------------------------------------------------

test("extractEpisodeInfo: bracket fansub style", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo("[SubsPlease] Show Name - 05 [1080p]");
  assert.deepEqual(clone(info), { rawTitle: "Show Name", season: null, episode: 5 });
});

test("extractEpisodeInfo: bracket fansub with version tag", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo("[Group] Show Name - 12v2 [x264]");
  assert.deepEqual(clone(info), { rawTitle: "Show Name", season: null, episode: 12 });
});

test("extractEpisodeInfo: scene/WEB-DL release style", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    "1 SHIBOYUGI.Playing.Death.Games.to.Put.Food.on.the.Table.S01E01.1080p.CR.WEB-DL.DUAL.AAC2.0.H.264-VARYG"
  );
  assert.deepEqual(clone(info), {
    rawTitle: "1 SHIBOYUGI Playing Death Games to Put Food on the Table",
    season: 1,
    episode: 1,
  });
});

test("extractEpisodeInfo: hyphen style without brackets", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo("Show Name - 05");
  assert.deepEqual(clone(info), { rawTitle: "Show Name", season: null, episode: 5 });
});

test("extractEpisodeInfo: unparseable filename returns null", () => {
  const { plugin } = setup();
  assert.equal(plugin.extractEpisodeInfo("randomfile_no_pattern_here"), null);
});

// --- titleCandidates --------------------------------------------------------

test("titleCandidates: strips leading sort number + tag when present", () => {
  const { plugin } = setup();
  const candidates = clone(
    plugin.titleCandidates("1 SHIBOYUGI Playing Death Games to Put Food on the Table")
  );
  assert.equal(candidates[0], "Playing Death Games to Put Food on the Table");
  assert.ok(candidates.includes("1 SHIBOYUGI Playing Death Games to Put Food on the Table"));
});

test("titleCandidates: plain title returns itself only", () => {
  const { plugin } = setup();
  assert.deepEqual(clone(plugin.titleCandidates("Show Name")), ["Show Name"]);
});

// --- manual overrides --------------------------------------------------------

test("getManualOverrides: parses multiple semicolon-separated entries", () => {
  const { env, plugin } = setup();
  env.store.set("manualOverrides", "shiboyugi=170567; another-show=12345");
  assert.deepEqual(clone(plugin.getManualOverrides()), [
    { keyword: "shiboyugi", id: 170567 },
    { keyword: "another-show", id: 12345 },
  ]);
});

test("getManualOverrides: ignores malformed entries", () => {
  const { env, plugin } = setup();
  env.store.set("manualOverrides", "noequalssign; good=42; bad=notanumber");
  assert.deepEqual(clone(plugin.getManualOverrides()), [{ keyword: "good", id: 42 }]);
});

test("findOverride: matches case-insensitively against full filename", () => {
  const { env, plugin } = setup();
  env.store.set("manualOverrides", "shiboyugi=170567");
  const match = plugin.findOverride("1 SHIBOYUGI.Playing.Death.Games.S01E01.mkv");
  assert.deepEqual(clone(match), { keyword: "shiboyugi", id: 170567 });
});

test("findOverride: returns null when nothing matches", () => {
  const { env, plugin } = setup();
  env.store.set("manualOverrides", "shiboyugi=170567");
  assert.equal(plugin.findOverride("[Group] Some Other Show - 01.mkv"), null);
});

// --- resolveMediaForFile / handleFileLoaded ---------------------------------

test("handleFileLoaded: resolves via manual override, skipping search", async () => {
  const calls = [];
  const { env, plugin } = setup((method, url, options) => {
    const body = options.data;
    calls.push(body.query.includes("Media(id:") ? "by-id" : "search");
    return {
      statusCode: 200,
      data: { data: { Media: { id: 170567, episodes: 12, title: { romaji: "Test Show" } } } },
    };
  });
  env.store.set("manualOverrides", "shiboyugi=170567");

  await plugin.handleFileLoaded(
    "file:///Anime/1%20SHIBOYUGI.Playing.Death.Games.S01E01.1080p.mkv"
  );

  assert.deepEqual(calls, ["by-id"]);
  assert.equal(plugin._state().currentMedia.id, 170567);
  assert.equal(plugin._state().currentMedia.episode, 1);
});

test("handleFileLoaded: falls back to the next title candidate when the first finds no match", async () => {
  const triedTitles = [];
  const fullTitle = "1 SHIBOYUGI Playing Death Games to Put Food on the Table";
  const strippedTitle = "Playing Death Games to Put Food on the Table";

  const { plugin } = setup((method, url, options) => {
    const searched = options.data.variables && options.data.variables.search;
    if (searched) triedTitles.push(searched);
    // Only the *full* (unstripped) title succeeds here, forcing the
    // resolver to fall through past the stripped candidate first.
    if (searched === fullTitle) {
      return {
        statusCode: 200,
        data: { data: { Media: { id: 999, episodes: 12, title: { romaji: fullTitle } } } },
      };
    }
    return { statusCode: 200, data: { data: { Media: null } } };
  });

  await plugin.handleFileLoaded(
    "file:///Anime/1%20SHIBOYUGI.Playing.Death.Games.to.Put.Food.on.the.Table.S01E01.mkv"
  );

  assert.deepEqual(triedTitles, [strippedTitle, fullTitle]);
  assert.equal(plugin._state().currentMedia.id, 999);
});

test("handleFileLoaded: no candidate matches leaves currentMedia null", async () => {
  const { plugin } = setup(() => ({ statusCode: 200, data: { data: { Media: null } } }));
  await plugin.handleFileLoaded("file:///Anime/Show%20Name%20-%2001.mkv");
  assert.equal(plugin._state().currentMedia, null);
});

// --- checkProgress: threshold + sync behaviour ------------------------------

test("checkProgress: does nothing below the watch threshold", async () => {
  let mutationCalled = false;
  let viewerCalled = false;
  const { env, plugin } = setup((method, url, options) => {
    const body = options.data;
    if (body.query.includes("Media(id:")) {
      return { statusCode: 200, data: { data: { Media: mediaResponse() } } };
    }
    if (body.query.includes("Viewer")) {
      viewerCalled = true;
      return { statusCode: 200, data: { data: { Viewer: { id: 1, name: "t" } } } };
    }
    if (body.query.includes("SaveMediaListEntry")) mutationCalled = true;
    return { statusCode: 200, data: { data: {} } };
  });
  env.store.set("accessToken", "tok");
  env.store.set("manualOverrides", "myshow=1");
  env.mock.core.status.duration = 1400;
  env.mock.core.status.position = 100; // ~7%, well below the 85% default threshold

  await plugin.handleFileLoaded("file:///Anime/myshow.S01E01.mkv");
  await plugin.checkProgress();

  assert.equal(mutationCalled, false);
  assert.equal(viewerCalled, false); // should bail before even checking AniList auth
  assert.equal(env.logs.some((l) => l.type === "osd"), false);
});

test("checkProgress: pushes progress once threshold is crossed", async () => {
  let lastMutationVars = null;
  const { env, plugin } = setup((method, url, options) => {
    const body = options.data;
    if (body.query.includes("Media(id:")) {
      return { statusCode: 200, data: { data: { Media: mediaResponse() } } };
    }
    if (body.query.includes("Viewer")) {
      return { statusCode: 200, data: { data: { Viewer: { id: 42, name: "tester" } } } };
    }
    if (body.query.includes("MediaList(mediaId")) {
      return { statusCode: 200, data: { data: { MediaList: { progress: 0 } } } };
    }
    if (body.query.includes("SaveMediaListEntry")) {
      lastMutationVars = body.variables;
      return { statusCode: 200, data: { data: { SaveMediaListEntry: {} } } };
    }
    return { statusCode: 200, data: { data: {} } };
  });
  env.store.set("accessToken", "tok");
  env.store.set("manualOverrides", "myshow=1");
  env.mock.core.status.duration = 1400;
  env.mock.core.status.position = 1300; // ~93%, above default 85% threshold

  await plugin.handleFileLoaded("file:///Anime/myshow.S01E01.mkv");
  await plugin.checkProgress();

  assert.deepEqual(clone(lastMutationVars), { mediaId: 1, progress: 1, status: "CURRENT" });
  assert.equal(env.logs.some((l) => l.type === "osd"), true);
});

test("checkProgress: marks COMPLETED on final episode", async () => {
  let lastMutationVars = null;
  const { env, plugin } = setup((method, url, options) => {
    const body = options.data;
    if (body.query.includes("Media(id:")) {
      return { statusCode: 200, data: { data: { Media: mediaResponse({ episodes: 1 }) } } };
    }
    if (body.query.includes("Viewer")) {
      return { statusCode: 200, data: { data: { Viewer: { id: 42, name: "tester" } } } };
    }
    if (body.query.includes("MediaList(mediaId")) {
      return { statusCode: 200, data: { data: { MediaList: { progress: 0 } } } };
    }
    if (body.query.includes("SaveMediaListEntry")) {
      lastMutationVars = body.variables;
      return { statusCode: 200, data: { data: { SaveMediaListEntry: {} } } };
    }
    return { statusCode: 200, data: { data: {} } };
  });
  env.store.set("accessToken", "tok");
  env.store.set("manualOverrides", "myshow=1");
  env.mock.core.status.duration = 1400;
  env.mock.core.status.position = 1300;

  await plugin.handleFileLoaded("file:///Anime/myshow.S01E01.mkv");
  await plugin.checkProgress();

  assert.equal(clone(lastMutationVars).status, "COMPLETED");
});

test("checkProgress: skips when it would regress existing progress (rewatch)", async () => {
  let mutationCalled = false;
  const { env, plugin } = setup((method, url, options) => {
    const body = options.data;
    if (body.query.includes("Media(id:")) {
      return { statusCode: 200, data: { data: { Media: mediaResponse() } } };
    }
    if (body.query.includes("Viewer")) {
      return { statusCode: 200, data: { data: { Viewer: { id: 42, name: "tester" } } } };
    }
    if (body.query.includes("MediaList(mediaId")) {
      // user has already watched up to episode 5
      return { statusCode: 200, data: { data: { MediaList: { progress: 5 } } } };
    }
    if (body.query.includes("SaveMediaListEntry")) {
      mutationCalled = true;
      return { statusCode: 200, data: { data: { SaveMediaListEntry: {} } } };
    }
    return { statusCode: 200, data: { data: {} } };
  });
  env.store.set("accessToken", "tok");
  env.store.set("manualOverrides", "myshow=1");
  env.mock.core.status.duration = 1400;
  env.mock.core.status.position = 1300;

  // rewatching episode 2, already at progress 5
  await plugin.handleFileLoaded("file:///Anime/myshow.S01E02.mkv");
  await plugin.checkProgress();

  assert.equal(mutationCalled, false);
});

test("checkProgress: skips silently when no access token is set", async () => {
  let mutationCalled = false;
  const { env, plugin } = setup((method, url, options) => {
    const body = options.data;
    if (body.query.includes("Media(id:")) {
      return { statusCode: 200, data: { data: { Media: mediaResponse() } } };
    }
    if (body.query.includes("SaveMediaListEntry")) mutationCalled = true;
    return { statusCode: 200, data: { data: {} } };
  });
  env.store.set("manualOverrides", "myshow=1");
  env.mock.core.status.duration = 1400;
  env.mock.core.status.position = 1300;

  await plugin.handleFileLoaded("file:///Anime/myshow.S01E01.mkv");
  await plugin.checkProgress();

  assert.equal(mutationCalled, false);
});
