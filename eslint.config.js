import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/**", ".next/**", ".next-*/**", "out/**", "test-data/**", "storage/**", "sidecar/**", ".agents/**", ".claude/**", ".taste-skill/**", "next-env.d.ts"] },
  ...tseslint.configs.recommended,
);
