const test = require("node:test");
const assert = require("node:assert/strict");
const { createMockIina, loadPlugin } = require("./iina-mock");

const clone = (x) => JSON.parse(JSON.stringify(x));

function setup() {
  const env = createMockIina();
  const plugin = loadPlugin(env);
  return { env, plugin };
}

// extractEpisodeInfo strips the extension itself in handleFileLoaded, so
// these fixtures are pre-stripped, matching what it actually receives.
const stripExt = (filename) => filename.replace(/\.[^.]+$/, "");

test("real fixture: bracket fansub, version tag - Isekai Ojisan", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("[Erai-raws] Isekai Ojisan - 01v2 [1080p][Multiple Subtitle][F1895F53].mkv")
  );
  assert.deepEqual(clone(info), { rawTitle: "Isekai Ojisan", season: null, episode: 1 });
});

test("real fixture: bracket fansub, hyphen inside title - NieR-Automata", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("[Erai-raws] NieR-Automata Ver1.1a - 01 [1080p][Multiple Subtitle][DD928942].mkv")
  );
  assert.deepEqual(clone(info), { rawTitle: "NieR-Automata Ver1.1a", season: null, episode: 1 });
});

test("real fixture: digits + version tag inside title - Mob Psycho 100 S3", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("[SubsPlease] Mob Psycho 100 S3 - 10v2 (1080p) [3B717070].mkv")
  );
  assert.deepEqual(clone(info), { rawTitle: "Mob Psycho 100 S3", season: null, episode: 10 });
});

test("real fixture: bracket group with underscores throughout - Akagi", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("[Taedium]_Akagi_-_01_[480p_DVD][Hi10p_H264_AC3][FD8294CA].mkv")
  );
  assert.deepEqual(clone(info), { rawTitle: "Akagi", season: null, episode: 1 });
});

test("real fixture: parenthesised group tag, underscores, no spaces - Cromartie High School", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(stripExt("(B-A)Cromartie_High_School_-_02_(99081115).mkv"));
  assert.deepEqual(clone(info), { rawTitle: "Cromartie High School", season: null, episode: 2 });
});

test("real fixture: no group tag, hyphen + episode title suffix - Aldnoah.Zero", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(stripExt("Aldnoah.Zero - 01 - Princess of Vers.mkv"));
  assert.deepEqual(clone(info), { rawTitle: "Aldnoah.Zero", season: null, episode: 1 });
});

test("real fixture: underscore-only, no group tag, no hyphen - Welcome to the NHK", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(stripExt("Welcome_to_the_NHK_01_(DVD_480p)_(Oyasumi).mkv"));
  assert.deepEqual(clone(info), { rawTitle: "Welcome to the NHK", season: null, episode: 1 });
});

test("real fixture: SxxExx with episode title suffix - Terror in Resonance", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(stripExt("Terror in Resonance - S01E11 - VON.mkv"));
  assert.deepEqual(clone(info), { rawTitle: "Terror in Resonance", season: 1, episode: 11 });
});

test("real fixture: SxxExx, no brackets, group after a bare hyphen - Tatami Time Machine Blues", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("The Tatami Time Machine Blues - S01E02 - 1080p WEB H.264 -NanDesuKa (DSNP).mkv")
  );
  assert.deepEqual(clone(info), { rawTitle: "The Tatami Time Machine Blues", season: 1, episode: 2 });
});

test("real fixture: no space before parenthesis after episode number - Tatami Galaxy", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(stripExt("[JacobSwaggedUp] The Tatami Galaxy - 07(BD 1280x720).mp4"));
  assert.deepEqual(clone(info), { rawTitle: "The Tatami Galaxy", season: null, episode: 7 });
});

test("real fixture: trailing END marker on final episode - Wotaku ni Koi wa Muzukashii", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("[Erai-raws] Wotaku ni Koi wa Muzukashii - 11 END [1080p][Multiple Subtitle].mkv")
  );
  assert.deepEqual(clone(info), { rawTitle: "Wotaku ni Koi wa Muzukashii", season: null, episode: 11 });
});

test("real fixture: fractional episode (special/OVA) is skipped, not truncated - 3-gatsu no Lion 11.5", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(
    stripExt("[Commie] 3-gatsu no Lion - 11.5 [BD 720p AAC] [15DC7517].mkv")
  );
  assert.equal(info, null);
});

test("real fixture: standard SubsPlease release - Spy x Family", () => {
  const { plugin } = setup();
  const info = plugin.extractEpisodeInfo(stripExt("[SubsPlease] Spy x Family - 13 (1080p) [384E4368].mkv"));
  assert.deepEqual(clone(info), { rawTitle: "Spy x Family", season: null, episode: 13 });
});

test("real fixture: non-video sidecar files (thumb.jpg, nfo) still parse without throwing", () => {
  const { plugin } = setup();
  // These never actually reach the plugin in practice (IINA only loads
  // video), but the parser should degrade gracefully rather than throw if
  // it's ever handed one.
  assert.doesNotThrow(() => {
    plugin.extractEpisodeInfo(stripExt("Aldnoah.Zero - 01 - Princess of Vers-thumb.jpg"));
    plugin.extractEpisodeInfo(stripExt("Aldnoah.Zero - 01 - Princess of Vers.nfo"));
  });
});
