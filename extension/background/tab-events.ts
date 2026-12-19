import { ERROR_MESSAGES as E } from "../core/error-messages.ts";
import type { TabAudioIcon } from "./tab-audio-icon.ts";
import type { TabController, TabSnapshot } from "./tab-controller.ts";

export interface TabEventSources {
  onCreated: {
    addListener: (callback: (tab: TabSnapshot) => void) => void;
  };
  onActivated: {
    addListener: (callback: (activeInfo: { tabId: number }) => void) => void;
  };
  onUpdated: {
    addListener: (
      callback: (
        tabId: number,
        changeInfo: { url?: string; mutedInfo?: { muted?: boolean; extensionId?: string } },
        tab: TabSnapshot
      ) => void
    ) => void;
  };
  onReplaced: {
    addListener: (callback: (addedTabId: number, removedTabId: number) => void) => void;
  };
  onRemoved: {
    addListener: (callback: (tabId: number) => void) => void;
  };
}

interface TabEventDependencies {
  tabs: TabEventSources;
  extensionId: string;
  controller: TabController;
  audioIcon: TabAudioIcon;
  shouldRemute: (tab: TabSnapshot) => Promise<boolean>;
  reportFailure: (message: string) => void;
}

export const createTabEvents = ({
  tabs,
  extensionId,
  controller,
  audioIcon,
  shouldRemute,
  reportFailure,
}: TabEventDependencies): void => {
  const onCreated = (tab: TabSnapshot): void => {
    void controller.reconcileTab(tab.id, tab);
    if (tab.active && tab.id !== undefined) {
      void audioIcon.refresh(tab.id, tab);
    }
  };

  const onActivated = ({ tabId }: { tabId: number }): void => {
    void audioIcon.refresh(tabId);
  };

  const onUpdated = (
    id: number,
    changes: { url?: string; mutedInfo?: { muted?: boolean; extensionId?: string } },
    tab: TabSnapshot
  ): void => {
    if (changes.mutedInfo || (changes.url !== undefined && tab?.active)) {
      void audioIcon.refresh(id, tab);
    }

    if (changes.url !== undefined) {
      void controller.reconcileTab(id);
      return;
    }

    if (!changes.mutedInfo || changes.mutedInfo.extensionId === extensionId) {
      return;
    }

    controller.ownershipChanged(id);
    if (changes.mutedInfo.muted !== false) {
      return;
    }

    void shouldRemute(tab)
      .then(async (required) => {
        if (required) {
          await controller.reconcileTab(id);
        }
        return required;
      })
      .catch(() => reportFailure(E.mutePreferenceReadFailed));
  };

  const onReplaced = (added: number, removed: number): void => {
    controller.forgetTab(removed);
    audioIcon.forget(removed);
    void controller.reconcileTab(added);
    void audioIcon.refresh(added);
  };

  const onRemoved = (id: number): void => {
    controller.forgetTab(id);
    audioIcon.forget(id);
  };

  tabs.onCreated.addListener(onCreated);
  tabs.onActivated.addListener(onActivated);
  tabs.onUpdated.addListener(onUpdated);
  tabs.onReplaced.addListener(onReplaced);
  tabs.onRemoved.addListener(onRemoved);
};
