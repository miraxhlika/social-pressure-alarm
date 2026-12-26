import type { AlarmDefinition } from '../types/alarm';
import { getRepeatRule, getRepeatRuleKey, getZonedParts } from './alarm-schedule';

function getAlarmUpdatedTimestamp(alarm: AlarmDefinition) {
  return new Date(alarm.updatedAt ?? alarm.scheduledFor ?? alarm.createdAt).getTime();
}

// Two one-time checkpoints at the same time on different dates are distinct.
function getOneTimeWallDateKey(alarm: AlarmDefinition) {
  if (alarm.repeatSchedule !== 'once' || !alarm.scheduledFor) {
    return '';
  }

  const scheduledDate = new Date(alarm.scheduledFor);

  if (Number.isNaN(scheduledDate.getTime())) {
    return '';
  }

  const { year, month, day } = getZonedParts(scheduledDate, alarm.timezone);
  return `${year}-${month}-${day}`;
}

function getAlarmSemanticKey(alarm: AlarmDefinition) {
  return [
    alarm.label.trim().toLowerCase(),
    alarm.expectedQrPayload.trim(),
    alarm.hour,
    alarm.minute,
    getRepeatRuleKey(getRepeatRule(alarm)),
    getOneTimeWallDateKey(alarm),
  ].join('::');
}

type LaterChoices = Pick<AlarmDefinition, 'attention' | 'stillUpMinutes' | 'proofMethod' | 'proofTagId'>;

/**
 * An older app version drops the choices it doesn't know. A copy without them must not turn an alarm
 * into a reminder, or a walk into a button. Switching the question after a check-in off is saved as 0,
 * so that is a choice too.
 */
function getLaterChoices(preferred: LaterChoices, other: LaterChoices): LaterChoices {
  const { proofMethod, proofTagId } = preferred.proofMethod ? preferred : other;
  return {
    attention: preferred.attention ?? other.attention,
    stillUpMinutes: preferred.stillUpMinutes ?? other.stillUpMinutes,
    proofMethod,
    proofTagId,
  };
}

function mergeAlarmDefinition(existing: AlarmDefinition, incoming: AlarmDefinition) {
  if (getAlarmUpdatedTimestamp(incoming) <= getAlarmUpdatedTimestamp(existing)) {
    const isMissingChoice = (['attention', 'stillUpMinutes', 'proofMethod'] as const).some(
      (choice) => existing[choice] === undefined && incoming[choice] !== undefined
    );
    return isMissingChoice ? { ...existing, ...getLaterChoices(existing, incoming) } : existing;
  }

  return {
    ...incoming,
    id: existing.id,
    clientId: existing.clientId ?? incoming.clientId ?? incoming.id,
    createdAt: existing.createdAt,
    ...getLaterChoices(incoming, existing),
  };
}

/**
 * Combine the account's, this phone's and the guest's checkpoints into one list.
 *
 * `uploadedAlarmIds` are the checkpoints this phone knows were on the account before. One of those
 * that the account no longer has was deleted on another phone, so it is dropped here instead of
 * being uploaded again. Anything else missing from the account has simply not been uploaded yet.
 */
export function mergeAlarmDefinitions(
  remoteAlarms: AlarmDefinition[],
  localAlarms: AlarmDefinition[],
  guestAlarms: AlarmDefinition[],
  uploadedAlarmIds: ReadonlySet<string> = new Set()
) {
  const mergedAlarms = [] as AlarmDefinition[];
  const alarmIdMap = new Map<string, string>();
  const dirtyAlarmIds = new Set<string>();

  const upsertAlarm = (alarm: AlarmDefinition, source: 'remote' | 'local' | 'guest') => {
    const incomingAlarm = {
      ...alarm,
      clientId: alarm.clientId ?? alarm.id,
      updatedAt: alarm.updatedAt ?? alarm.createdAt,
    };
    const semanticKey = getAlarmSemanticKey(incomingAlarm);
    const existingIndex = mergedAlarms.findIndex(
      (candidate) =>
        candidate.id === incomingAlarm.id ||
        candidate.clientId === incomingAlarm.clientId ||
        getAlarmSemanticKey(candidate) === semanticKey
    );

    if (existingIndex === -1) {
      if (source === 'local' && uploadedAlarmIds.has(alarm.id)) {
        return;
      }

      mergedAlarms.push(incomingAlarm);
      alarmIdMap.set(alarm.id, incomingAlarm.id);

      if (source !== 'remote') {
        dirtyAlarmIds.add(incomingAlarm.id);
      }

      return;
    }

    const existingAlarm = mergedAlarms[existingIndex];
    const nextAlarm = mergeAlarmDefinition(existingAlarm, incomingAlarm);
    mergedAlarms[existingIndex] = nextAlarm;

    if (source !== 'remote' && nextAlarm !== existingAlarm) {
      dirtyAlarmIds.add(nextAlarm.id);
    }

    if (source !== 'remote') {
      alarmIdMap.set(alarm.id, nextAlarm.id);
    }
  };

  remoteAlarms.forEach((alarm) => upsertAlarm(alarm, 'remote'));
  localAlarms.forEach((alarm) => upsertAlarm(alarm, 'local'));
  guestAlarms.forEach((alarm) => upsertAlarm(alarm, 'guest'));

  return {
    alarms: mergedAlarms,
    alarmIdMap,
    dirtyAlarmIds,
  };
}
