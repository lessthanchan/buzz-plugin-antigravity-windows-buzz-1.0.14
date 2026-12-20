// Replaces buzz-app's mermaid validator: Pele loads its renderer as a separate
// chunk, which Plugin API v1 (one JS module) cannot ship. Diagrams a Buzz tool
// call carries are then not checked here; Buzz draws them itself.
import type { CodeBlockValidator } from "@buzz/features/markdown/code-fences";

export const MERMAID_RENDER_OPTIONS = {
  links: false,
  images: false,
  outputLimit: 250_000,
} as const;

export const mermaidValidator: CodeBlockValidator = {
  id: "mermaid",
  title: "Mermaid diagram",
  matches: (language) => language.toLowerCase() === "mermaid",
  validate: async () => undefined,
};
