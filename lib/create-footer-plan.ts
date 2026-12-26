import type { Reach } from './attention-choice-plan';
import { formatScheduleDateLabel } from './create-schedule-plan';

/**
 * The button at the bottom of the form and the line under it. No React Native
 * imports so Deno can test it.
 */

/** The one thing worth checking before saving: when it will actually go off. */
export function getFirstRunCopy(
  { firstRun, formattedTime, reach }: { firstRun: Date | null; formattedTime: string; reach: Reach },
  now = Date.now()
) {
  return firstRun && firstRun.getTime() > now
    ? `First ${reach === 'alarm' ? 'alarm' : 'reminder'} ${formatScheduleDateLabel(firstRun, new Date(now)).replace(/^T/, 't')} at ${formattedTime}`
    : '';
}

/** What iOS will ask on saving, or when it first goes off. */
export function getSaveHelper({
  asksForSteps,
  firstRunCopy,
  isAlarmChosen,
  reach,
}: {
  asksForSteps: boolean;
  firstRunCopy: string;
  isAlarmChosen: boolean;
  reach: Reach;
}) {
  switch (reach) {
    case 'ask-alarms':
      return `You’ll be asked to allow alarms${asksForSteps ? ' and step counting' : ''} when you save.`;
    case 'ask-notifications':
      return `You’ll be asked to allow notifications${asksForSteps ? ' and step counting' : ''} when you save.`;
    case 'nothing':
      return isAlarmChosen
        ? 'Alarms and notifications are off. You can still save.'
        : 'Allow notifications to save a reminder.';
    default:
      return asksForSteps ? 'You’ll be asked to allow step counting when you save.' : firstRunCopy;
  }
}

export type FooterAction = 'save' | 'open-settings' | 'go-to-link' | 'scan-code' | 'tap-tag';

export function getFooter({
  activeStep,
  canSave,
  isAlarmChosen,
  isReadingTag,
  isTag,
  notifications,
  reach,
  saveHelper,
  saveLabel,
  tagTaps,
}: {
  activeStep: 1 | 2;
  /** Nothing has to be linked, or it already is. */
  canSave: boolean;
  isAlarmChosen: boolean;
  isReadingTag: boolean;
  isTag: boolean;
  notifications: 'granted' | 'provisional' | 'denied' | 'undetermined';
  reach: Reach;
  saveHelper: string;
  saveLabel: string;
  /** Whether the first of the two taps is done. */
  tagTaps: 0 | 1;
}): { action: FooterAction; helper: string; label: string } {
  if (canSave) {
    if (reach === 'nothing' && !isAlarmChosen) {
      return {
        action: 'open-settings',
        helper: 'Allow notifications in Settings, then come back to save your reminder.',
        label: 'Open Settings',
      };
    }

    return {
      action: 'save',
      helper:
        reach === 'reminder' && notifications === 'provisional'
          ? 'Notifications are delivered quietly. Enable alerts in Settings for sound.'
          : saveHelper,
      label: saveLabel,
    };
  }

  if (activeStep === 2) {
    return isTag
      ? {
          action: 'tap-tag',
          helper: 'Hold the top of your iPhone on the tag.',
          label: isReadingTag ? 'Waiting for your tag' : tagTaps === 1 ? 'Tap it again' : 'Tap your tag',
        }
      : {
          action: 'scan-code',
          helper: 'Scan a QR code or barcode at the real place or object.',
          label: 'Link a code',
        };
  }

  const next = isTag ? 'Link your tag next.' : 'Choose a code next.';
  return {
    action: 'go-to-link',
    helper:
      reach === 'ask-alarms'
        ? `${next} We’ll ask about alarms when you save.`
        : reach === 'ask-notifications'
          ? `${next} We’ll ask about notifications when you save.`
          : '',
    label: isTag ? 'Link a tag' : 'Link a proof code',
  };
}
