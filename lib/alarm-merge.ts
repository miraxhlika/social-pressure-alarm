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

/**
 * An older app version drops `attention` and `stillUpMinutes`. A copy without them must not turn an
 * alarm into a reminder. Off is saved as 0, so a newer copy can still switch the question off.
 */
function mergeAlarmDefinition(existing: AlarmDefinition, incoming: AlarmDefinition) {
  if (getAlarmUpdatedTimestamp(incoming) <= getAlarmUpdatedTimestamp(existing)) {
    const missing = {
      ...(existing.attention === undefined && incoming.attention !== undefined
        ? { attention: incoming.attention }
        : {}),
      ...(existing.stillUpMinutes === undefined && incoming.stillUpMinutes !== undefined
        ? { stillUpMinutes: incoming.stillUpMinutes }
        : {}),
    };
    return Object.keys(missing).length > 0 ? { ...existing, ...missing } : existing;
  }

  return {
    ...incoming,
    id: existing.id,
    clientId: existing.clientId ?? incoming.clientId ?? incoming.id,
    createdAt: existing.createdAt,
    attention: incoming.attention ?? existing.attention,
    stillUpMinutes: incoming.stillUpMinutes ?? existing.stillUpMinutes,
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
