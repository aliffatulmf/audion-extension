# Audio Muter

Audio Muter is a Chrome and Edge extension that keeps tabs silent by rule. You
write the hostnames, URLs, or regular expressions you never want to hear, and
every matching tab is muted as it loads, navigates, or as your rules change.

## Features

- Mutes any tab whose address matches one of your rules, and releases the mute when no rule matches anymore.
- Restores the mute after a manual unmute on matching domains, subdomains and exact URLs. Regex-only matches still allow manual unmuting when both broader preferences are off.
- Shows a distinct speaker icon per mute state, mirrored by an **On** / **Off** pill in the popup.
- **Mute All Tabs** silences every accessible tab in every window, including private windows, no matter what the rules say.
- **Incognito Auto-Mute** keeps private-window tabs muted as they open. It is On by default once you allow private-window access.
- Saves each edit as you type and applies the rules when you leave the editor, so closing the popup never loses your work.

## Rules

Enter one rule per line. Blank lines and lines starting with `#` are comments.

| Rule             | Example                             | Matches                                                    |
| ---------------- | ----------------------------------- | ---------------------------------------------------------- |
| Domain           | example.com                         | The domain and its subdomains. IP addresses match exactly. |
| Subdomain        | api.example.com                     | The subdomain and its descendants.                         |
| Scheme-less URL  | example.com/api?v=1#top             | The normalized HTTP and HTTPS versions of that exact URL.  |
| Absolute URL     | https://example.com/api?v=1#top     | That exact normalized URL, including its scheme.           |
| JavaScript regex | `/^https?:\/\/.*\.example\.com\//i` | The matching complete serialized HTTP or HTTPS URL.        |

## Install

### With Developer mode

1. Open `chrome://extensions` in Chrome or `edge://extensions` in Edge.
2. Enable **Developer mode**, choose **Load unpacked**, and select the [extension](extension/) directory. Nothing is hosted or published; the extension loads straight from this folder.
3. Open Audio Muter from the toolbar. For private windows, open the extension's details and turn on **Allow in Incognito** or **Allow in InPrivate**.

### Let users install with `ExtensionInstallAllowlist`

Use this option on managed Windows devices that permit self-hosted extensions. The allowlist exempts Audio Muter from an extension blocklist. Users still choose whether to install it and can remove it later. For [self-hosted Edge extensions](https://learn.microsoft.com/en-us/deployedge/microsoft-edge-manage-extensions-webstore), Windows must be joined to Active Directory, including hybrid join. Microsoft Entra join alone is insufficient.

1. Run `npm run build` and copy the printed extension ID. Keep `dist/audio-muter.pem` private and reuse it for future builds so the ID stays the same.
2. Host the generated `dist/audio-muter-<version>.crx` and a page linking to it in a dedicated HTTPS directory you control. Serve the CRX as `application/x-chrome-extension`. [Chromium requires both the linking page and the CRX URL to match allowed sources](https://chromium.googlesource.com/chromium/src/+/HEAD/components/policy/resources/templates/policy_definitions/Extensions/ExtensionInstallSources.yaml).
3. As an administrator, use the registry base for your browser.

   | Browser | Registry base                           | Policy page       |
   | ------- | --------------------------------------- | ----------------- |
   | Chrome  | `HKLM\SOFTWARE\Policies\Google\Chrome`  | `chrome://policy` |
   | Edge    | `HKLM\SOFTWARE\Policies\Microsoft\Edge` | `edge://policy`   |

   Under that base, add a string value (`REG_SZ`) in each subkey below. Use the next unused number as the value name in each list, starting with `1`. Preserve existing entries.

   | Subkey                      | Value data                                                                    |
   | --------------------------- | ----------------------------------------------------------------------------- |
   | `ExtensionInstallAllowlist` | The 32-character extension ID alone, with no update URL                       |
   | `ExtensionInstallSources`   | `https://extensions.example.com/audio-muter/*` with your actual host and path |

4. Open the policy page, select **Reload policies**, and verify both entries appear without errors. Open the hosted page, click the CRX link, and confirm installation. Check for Audio Muter on `chrome://extensions` or `edge://extensions`.

### Install automatically with `ExtensionInstallForcelist`

This installs a packaged copy without Developer mode and without a web server. The policy only accepts an off-store extension on a managed device: Windows joined to Active Directory or Microsoft Entra, or enrolled in Chrome Enterprise Core, and macOS managed by MDM or a domain.

1. Run `npm run build`. It prints the extension ID and writes `dist/audio-muter-<version>.crx`. The `audio-muter.pem` signing key it reuses sits in the same `dist/` folder; keep it, because a different key means a different ID.
2. Copy the archive where the policy will read it, then save an update manifest next to it, replacing the ID and the file path:

   ```xml
   <?xml version='1.0' encoding='UTF-8'?>
   <gupdate xmlns='http://www.google.com/update2/response' protocol='2.0'>
     <app appid='<extension ID from step 1>'>
       <updatecheck codebase='file:///C:/audio-muter/audio-muter-<version from manifest.json>.crx' version='<version from manifest.json>' />
     </app>
   </gupdate>
   ```

3. Add the policy as a string value named `1`, holding `<extension ID>;file:///C:/audio-muter/updates.xml`:

   | Browser | Registry key                                                      |
   | ------- | ----------------------------------------------------------------- |
   | Chrome  | `HKLM\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist`  |
   | Edge    | `HKLM\SOFTWARE\Policies\Microsoft\Edge\ExtensionInstallForcelist` |

4. Restart the browser. The extension installs silently and cannot be removed from its Extensions page, so delete the policy value to uninstall it.

The policy supplies the archive for the first install only, and this extension sets no `update_url` in its manifest, so it does not update itself. To install a newer build, bump `version` in the update manifest, then remove the policy value, restart, and add it back. If the browser refuses the install, check that the device is actually managed and that the path in `codebase` is a full `file:///` URL with forward slashes.
