import { ERROR_MESSAGES as E } from "../core/error-messages.js";

export function createTabEvents({ tabs, extensionId, controller, audioIcon, shouldRemute, reportFailure }) {
  function onCreated(tab) {
    void controller.reconcileTab(tab.id, tab);
    if (tab.active) {
      void audioIcon.refresh(tab.id, tab);
    }
  }

  function onActivated({ tabId }) {
    void audioIcon.refresh(tabId);
  }

  function onUpdated(id, changes, tab) {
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
      .then((required) => {
        if (required) {
          return controller.reconcileTab(id);
        }
      })
      .catch(() => reportFailure(E.mutePreferenceReadFailed));
  }

  function onReplaced(added, removed) {
    controller.forgetTab(removed);
    audioIcon.forget(removed);
    void controller.reconcileTab(added);
    void audioIcon.refresh(added);
  }

  function onRemoved(id) {
    controller.forgetTab(id);
    audioIcon.forget(id);
  }

  tabs.onCreated.addListener(onCreated);
  tabs.onActivated.addListener(onActivated);
  tabs.onUpdated.addListener(onUpdated);
  tabs.onReplaced.addListener(onReplaced);
  tabs.onRemoved.addListener(onRemoved);
}
