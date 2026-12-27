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
  // A picked circle that isn't told anything yet. The open row says it, and a note does once it closes.
  const undecided = circleId && !settings ? `${circleName} won’t see anything until you choose what to share.` : '';

  return (
    <CreateFieldRow
      description={settings ? getSharedOutcomeLabel(settings) : undecided || 'Nobody else is told how it went'}
      expanded={expanded}
      note={expanded ? '' : undecided}
      onPress={onToggle}
      title="Who sees it"
      value={settings ? circleName : 'Only you'}>
      <SharingEditor onOpenAccount={onOpenAccount} onOpenCircles={onOpenCircles} sharing={sharing} />
    </CreateFieldRow>
  );
}
