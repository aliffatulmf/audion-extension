export const ERROR_MESSAGES = {
  stagedEditSaveFailed: "Rule not saved. Keep the popup open. Try again.",
  ruleSaveFailed: "Change not saved. Check local storage space. Try again.",
  changeSaveFailed: "Change not saved. Try again.",
  incognitoAutoMuteSaveFailed: "Incognito Auto-Mute not saved. Try again.",
  muteAllSaveFailed: "Mute All Tabs not saved. Try again.",
  rulesLoadFailed: "Rules did not load. Close the popup. Open it again.",
  popupLoadFailed: "Audion did not load. Close the popup. Open it again.",
  staleChange: "Tab or rules changed. Try again.",
  refreshFailed: "Popup did not refresh.",
  tabUnavailable: "Current tab is not available.",
  tabAudioUpdateFailed: "Tab audio did not change. Navigate the tab or change a mute setting. Try again.",
  tabsReadFailed: "Open tabs could not be read. Change a rule or reload the extension. Try again.",
  mutePreferenceReadFailed: "Mute preference did not load.",
  rulesRefreshFailed: "Rules did not refresh from local storage.",
  recoveredEditApplyFailed: "Recovered rule edit was not applied.",
  stagedEditsRecoverFailed: "Staged rule edits were not recovered.",
} as const;

export type ErrorKey = keyof typeof ERROR_MESSAGES;
