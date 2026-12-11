export function actionLabels({ hostname, url } = {}) {
  return {
    hostname: hostname ? "Unmute Domain" : "Mute Domain",
    url: url ? "Unmute URL" : "Mute URL",
  };
}
