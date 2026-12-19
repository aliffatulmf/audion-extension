export interface ActionLabelSource {
  hostname?: string | boolean;
  url?: string | boolean;
}

export interface ActionLabels {
  hostname: string;
  url: string;
}

export const actionLabels = ({ hostname, url }: ActionLabelSource = {}): ActionLabels => ({
  hostname: hostname ? "Unmute Domain" : "Mute Domain",
  url: url ? "Unmute URL" : "Mute URL",
});
