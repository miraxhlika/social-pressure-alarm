import { CreateFieldRow } from '@/components/create/field-row';
import { AccountabilityEditor } from '@/components/create/sharing-editor';
import type { CreateSharing } from '@/hooks/use-create-sharing';
import { findCircleName, getSharedOutcomeLabel } from '@/lib/social/settings';

/** Who sees how it went. */
export function SharingField({
  expanded,
  onOpenAccount,
  onOpenCircles,
  onToggle,
  sharing,
}: {
  expanded: boolean;
  onOpenAccount: () => void;
  onOpenCircles: () => void;
  onToggle: () => void;
  sharing: CreateSharing;
}) {
  const { settings } = sharing;

  return (
    <CreateFieldRow
      description={settings ? getSharedOutcomeLabel(settings) : 'Not shared'}
      expanded={expanded}
      onPress={onToggle}
      title="Accountability"
      value={settings ? findCircleName(sharing.circles, settings.circleId) ?? 'Shared circle' : 'Private'}>
      <AccountabilityEditor onOpenAccount={onOpenAccount} onOpenCircles={onOpenCircles} sharing={sharing} />
    </CreateFieldRow>
  );
}
