import { type RefObject, useState } from 'react';
import { type TextInputInstance } from 'react-native';

import { AppInput } from '@/components/ui/app-input';
import type { CreateDetails } from '@/hooks/use-create-details';
import { MAX_CHECKPOINT_NAME_LENGTH } from '@/types/alarm';

/** iOS owns the text while someone types, so this only ever starts with a name. Mount it again to replace it. */
export function NameField({
  details,
  error,
  inputRef,
  onFocus,
}: {
  details: CreateDetails;
  error?: string;
  inputRef: RefObject<TextInputInstance | null>;
  onFocus: () => void;
}) {
  const [initialName] = useState(details.label);

  return (
    <AppInput
      accessibilityLabel="Checkpoint name"
      autoCapitalize="sentences"
      autoCorrect={false}
      defaultValue={initialName}
      error={error}
      maxLength={MAX_CHECKPOINT_NAME_LENGTH}
      onChangeText={details.changeLabel}
      onEndEditing={(event) => details.changeLabel(event.nativeEvent.text)}
      onFocus={onFocus}
      placeholder="Checkpoint name"
      ref={inputRef}
      variant="title"
    />
  );
}
