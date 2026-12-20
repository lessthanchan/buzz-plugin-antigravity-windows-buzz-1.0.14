// The models Antigravity offers on this computer, for the New agent dialog, the
// Settings tab and the model pick on a mention. Antigravity has no model-list
// command; ACP lists config options per session, so each read comes from a
// short-lived `agy acp`'s throwaway session (./setup.ts), which also matches
// the login the owner's Antigravity Google login (`agy acp --login`) set up, with no model catalog in this
// plugin.

/** A list is kept this long, so opening several dialogs and settings runs
 * Antigravity once. A model added since shows after this, or at once with the
 * dialog's "Check again". */
export const MODELS_TTL_MS = 5 * 60_000;

/** The catalog read failed or gave no model: Antigravity is missing, or Antigravity Google login (`agy acp --login`)
 * was never done. */
export class ModelListError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ModelListError";
  }
}

/** A saved model as the model and level choices it holds. Antigravity keeps the
 * level as its own `thinking` config option, never in the model id, so a saved
 * model is always whole. Kept for the views, which share the OpenCode
 * plugin's shape. */
export function splitVariant(
  model: string,
  _ids: readonly string[] = [],
): Readonly<{ model: string; effort: string }> {
  return { model, effort: "" };
}

/** Reads and caches Antigravity's model list. */
export class ModelList {
  private cached: { at: number; ids: Promise<string[]> } | undefined;
  constructor(private readonly readModels: () => Promise<readonly string[]>) {}

  /** Drops the kept list: a setup check must see a login done just now. */
  forget() {
    this.cached = undefined;
  }

  /** The model ids, read again after `MODELS_TTL_MS` or a failure. */
  ids(): Promise<string[]> {
    const now = Date.now();
    if (this.cached && now - this.cached.at < MODELS_TTL_MS)
      return this.cached.ids;
    const ids = (async () => {
      const list = await this.readModels();
      if (!list.length)
        throw new ModelListError(
          "Antigravity lists no models. Log in with Antigravity Google login (`agy acp --login`) in a terminal.",
        );
      return [...list];
    })();
    const entry = { at: now, ids };
    this.cached = entry;
    // A failed read is not kept: the next call tries again.
    ids.catch(() => {
      if (this.cached === entry) this.cached = undefined;
    });
    return ids;
  }
}
