import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { Plot } from '@/components/ui/plot';
import { SpinnerText } from '@/components/ui/spinner';
import { AppColors, TextPresets } from '@/constants/theme';
import { listCircleMembers } from '@/lib/social/circles';

type PreviewProps = {
  colors: AppColors;
  names: string[];
  misses: boolean;
  clears: boolean;
  example?: boolean;
};

export function OutcomePreview({ colors, names, misses, clears, example }: PreviewProps) {
  return (
    <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
      <Text style={[TextPresets.label, { color: colors.text }]}>
        {example ? 'Example only · ' : ''}{misses || clears ? 'Sample feed post' : 'Private · only you'}
      </Text>
      <Text style={[TextPresets.body, { color: colors.textSoft }]}>
        {misses || clears ? 'Visible to ' : 'If you share, visible to '}{names.join(', ')}.
        {!example && ' Membership can change.'}
      </Text>
      {([
        [misses, 'missed', 'Alex missed Morning walk', 'Misses stay private'],
        [clears, 'cleared', 'Alex cleared Morning walk', 'Clears stay private'],
      ] as const).map(([isShared, status, post, kept]) => (
        <View key={status} style={{ alignItems: 'center', flexDirection: 'row', gap: 12 }}>
          <Plot size={18} status={isShared ? status : 'idle'} />
          <Text style={[TextPresets.body, { color: isShared ? colors.text : colors.textSoft, flex: 1 }]}>
            {isShared ? post : kept}
          </Text>
        </View>
      ))}
    </View>
  );
}

// Mount per circle so a previous roster can never unlock a new audience.
export function CircleOutcomeChoices({ circleId, colors, misses, clears, children }: Omit<PreviewProps, 'names'> & {
  circleId: string;
  children: React.ReactNode;
}) {
  const [names, setNames] = useState<string[]>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    void listCircleMembers(circleId).then(members => {
      if (!current) return;
      if (!members.some(member => member.isMe)) throw new Error('Missing membership');
      setNames(members.filter(member => !member.isMe).map(member =>
        member.handle ? member.displayName + ' (@' + member.handle.replace(/^@/, '') + ')' : member.displayName
      ));
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [circleId, attempt]);

  if (!names?.length) {
    return (
      <View style={{ gap: 8 }}>
        {failed || names ? (
          <Text style={[TextPresets.body, { color: colors.textSoft }]}>
            {failed ? 'Couldn’t verify who can see outcomes.' : 'You’re the only member.'}
          </Text>
        ) : (
          <SpinnerText label="Checking circle members" textStyle={TextPresets.body} />
        )}
        {(misses || clears) && (
          <Text style={[TextPresets.body, { color: colors.textSoft }]}>
            Your existing sharing selection is still on. Choose Only you to stop sharing.
          </Text>
        )}
        {failed && <AppButton label="Retry" onPress={() => { setFailed(false); setAttempt(value => value + 1); }} size="compact" />}
      </View>
    );
  }
  return (
    <>
      <OutcomePreview colors={colors} names={names} misses={misses} clears={clears} />
      {children}
    </>
  );
}
