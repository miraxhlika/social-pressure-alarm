import { ReadingRow } from '@/components/ui/reading-row';
import { NOTHING_TO_COUNT, WeekRecord, formatDays } from '@/lib/week-marks';

/** The last seven days as one figure in a list of figures. */
export function DaysRow({ record }: { record: WeekRecord }) {
  const days = formatDays(record);

  return (
    <ReadingRow
      helper={days ? 'Days with nothing missed' : NOTHING_TO_COUNT}
      label="Last 7 days"
      value={days ? `${record.keptDays} of ${record.countedDays}` : '—'}
    />
  );
}
