# Serialize rule writes in the spanning service worker

Normal and authorized private popups share one rule document. Every editor input is submitted immediately to the spanning service worker, which serializes changes and acknowledges each successful storage write. A stale edit rebases when its changes are separate from intervening edits. An overlap persists as a recoverable draft so a popup can close without either author’s text being overwritten.
