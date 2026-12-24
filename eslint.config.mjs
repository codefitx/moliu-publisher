import obsidianmd from "eslint-plugin-obsidianmd";

export default [
  {
    ignores: ["main.js", "dist/**", "node_modules/**", ".claude/**"],
  },
  ...obsidianmd.configs.recommended,
  {
    // Detached export documents have no Obsidian DOM helpers. Their portable
    // clipboard HTML must carry inline CSS rather than application classes.
    files: ["src/core/markdown.ts", "src/core/wechat-html.ts", "src/core/preflight-measure.ts"],
    rules: { "obsidianmd/prefer-create-el": "off", "obsidianmd/no-static-styles-assignment": "off" },
  },
  {
    // Proper product terms (AppID / AppSecret / SecretStorage) are intentional.
    files: ["src/ui/wechat-account-modal.ts"],
    rules: { "obsidianmd/ui/sentence-case": "off" },
  },
  {
    // Browser-only regression pages render locally generated fixtures and use
    // fetch solely for their loopback test server, outside the plugin runtime.
    files: ["scripts/compat/*.js"],
    languageOptions: { globals: { Darkmode: "readonly", VerifyArticleStructure: "readonly", RasterPipeline: "readonly" } },
    rules: { "no-unsanitized/property": "off", "@microsoft/sdl/no-inner-html": "off", "no-restricted-globals": "off" },
  },
  {
    // Node-only host adapters load bundles built from this repository, not user HTML.
    files: ["tests/**/*.mjs", "scripts/compat/**/*.mjs"],
    rules: { "obsidianmd/no-global-this": "off", "no-unsanitized/method": "off" },
  },
  {
    files: ["src/**/*.ts"],
    languageOptions: {
      parserOptions: {
        project: "./tsconfig.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "no-console": ["error", { "allow": ["warn", "error"] }],
    },
  },
];
