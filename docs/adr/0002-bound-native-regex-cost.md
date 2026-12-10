# Bound native regex cost within the existing permissions

Regex evaluation stays in the service worker alongside hostname and URL matching to keep the extension’s permission baseline. Native JavaScript regex provides familiar syntax and flags. Conservative pattern checks and input limits reduce backtracking risk while preserving the two-permission manifest. A hard execution timeout would require an isolated worker hosted by an offscreen document and its additional permission.
