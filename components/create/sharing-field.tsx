import { CreateFieldRow } from '@/components/create/field-row';
import { SharingEditor } from '@/components/create/sharing-editor';
import type { CreateSharing } from '@/hooks/use-create-sharing';
import { findCircleName, getSharedOutcomeLabel } from '@/lib/social/settings';

/** The people behind a checkpoint: today a circle that sees how it went. Nobody, unless it is picked. */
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
  const { circleId, circles, settings } = sharing;
  const circleName = (circleId && findCircleName(circles, circleId)) || 'Your circle';

  return (
    <CreateFieldRow
      description={settings ? getSharedOutcomeLabel(settings) : 'Nobody else is told how it went'}
      expanded={expanded}
      note={circleId && !settings ? `${circleName} won’t see anything until you choose what to share.` : ''}
      onPress={onToggle}
      title="Who sees it"
      value={settings ? circleName : 'Only you'}>
      <SharingEditor onOpenAccount={onOpenAccount} onOpenCircles={onOpenCircles} sharing={sharing} />
    </CreateFieldRow>
  );
}
