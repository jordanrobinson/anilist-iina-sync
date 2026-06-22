// Minimal mock of IINA's plugin `iina` global, just enough surface area to
// load and exercise main.js under Node's test runner.
//
// Usage in a test file:
//
//   const { createMockIina, loadPlugin } = require("./iina-mock");
//   const mock = createMockIina();
//   const plugin = loadPlugin(mock);
//   // plugin.extractEpisodeInfo(...), plugin._state(), etc.

const fs = require("fs");
const path = require("path");
const vm = require("vm");

function createMockIina(overrides = {}) {
  const store = new Map(); // preferences key/value store
  const logs = [];

  // httpResponses: a function (method, url, options) => { statusCode, data, text }
  // Tests override this to script AniList's responses.
  let httpHandler =
    overrides.httpHandler ||
    (() => ({ statusCode: 200, data: { data: {} }, text: "" }));

  const mock = {
    core: {
      status: {
        idle: false,
        position: 0,
        duration: 0,
        url: "",
      },
      osd: (msg) => logs.push({ type: "osd", msg }),
    },
    event: {
      _handlers: {},
      on(name, fn) {
        this._handlers[name] = fn;
      },
      // test helper, not part of the real IINA API
      _trigger(name, ...args) {
        if (this._handlers[name]) return this._handlers[name](...args);
      },
    },
    http: {
      async post(url, options) {
        return httpHandler("POST", url, options);
      },
      async get(url, options) {
        return httpHandler("GET", url, options);
      },
    },
    preferences: {
      get(key) {
        return store.has(key) ? store.get(key) : undefined;
      },
      set(key, value) {
        store.set(key, value);
      },
      sync() {
        /* no-op in tests, writes are already synchronous */
      },
    },
    console: {
      log: (msg) => logs.push({ type: "log", msg }),
    },
  };

  return {
    mock,
    store,
    logs,
    setHttpHandler(fn) {
      httpHandler = fn;
    },
  };
}

// Loads main.js fresh into its own VM context with the given mock `iina`
// global injected, and __ANILIST_SYNC_TEST__ set so it doesn't try to
// register real event listeners / timers on load.
function loadPlugin(mockEnv, mainPath = path.join(__dirname, "..", "main.js")) {
  const code = fs.readFileSync(mainPath, "utf8");

  const sandbox = {
    iina: mockEnv.mock,
    __ANILIST_SYNC_TEST__: true,
    module: { exports: {} },
    console: mockEnv.mock.console, // in case anything uses bare `console`
    setInterval: () => null, // never actually schedule timers in tests
    clearInterval: () => {},
    Promise,
    JSON,
    Object,
    Array,
    Set,
    Map,
    decodeURIComponent,
    parseInt,
    Number,
    String,
    RegExp,
  };
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: "main.js" });

  return sandbox.module.exports;
}

module.exports = { createMockIina, loadPlugin };
