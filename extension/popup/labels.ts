export interface ActionLabelSource {
  hostname?: string | boolean;
  url?: string | boolean;
  excludeHostname?: string | boolean;
  excludeUrl?: string | boolean;
}

export interface ActionLabels {
  hostname: string;
  url: string;
  excludeHostname: string;
  excludeUrl: string;
}

export const actionLabels = ({
  hostname,
  url,
  excludeHostname,
  excludeUrl,
}: ActionLabelSource = {}): ActionLabels => ({
  hostname: hostname ? "Unmute Domain" : "Mute Domain",
  url: url ? "Unmute URL" : "Mute URL",
  excludeHostname: excludeHostname ? "Unexclude Domain" : "Exclude Domain",
  excludeUrl: excludeUrl ? "Unexclude URL" : "Exclude URL",
});
