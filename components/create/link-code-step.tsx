import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { ProofCodeCamera } from '@/components/proof-code-camera';
import { AppButton } from '@/components/ui/app-button';
import { AppIconButton } from '@/components/ui/app-icon-button';
import { FlowListRow, FlowPanel, FlowSectionLabel } from '@/components/ui/flow-primitives';
import { MadeCodeImage } from '@/components/ui/made-code-image';
import { Plot } from '@/components/ui/plot';
import { StatusPill } from '@/components/ui/status-pill';
import { Fonts, Radius, Spacing, TextPresets, getAppColors } from '@/constants/theme';
import type { useCodeSticker } from '@/hooks/use-code-sticker';
import { useColorScheme } from '@/hooks/use-color-scheme';
import type { ProofCode } from '@/hooks/use-proof-code';
import { isMadeCode } from '@/lib/code-sticker-plan';
import { buildSavedCodeId, getLinkModeLabel } from '@/lib/create-proof-plan';
import { haptics } from '@/lib/haptics';
import { PROOF_CODE_BARCODE_TYPES, SCANNER_DISTANCE_HINT } from '@/lib/scanner-camera';

/** Picks the code that clears the checkpoint, and offers to try it before the first run. */
export function LinkCodeStep({
  code,
  error,
  onScannerLayout,
  onUseConfirmInstead,
  shouldShowCameraFallback,
  sticker,
}: {
  code: ProofCode;
  error?: string;
  onScannerLayout: (y: number) => void;
  onUseConfirmInstead: () => void;
  shouldShowCameraFallback: boolean;
  sticker: ReturnType<typeof useCodeSticker>;
}) {
  const colors = getAppColors(useColorScheme());
  const { linkMode, payload: expectedQrPayload, scanner, verifiedAt: proofCodeVerifiedAt } = code;
  const [isTorchEnabled, setIsTorchEnabled] = useState(false);
  const [walkingTo, setWalkingTo] = useState('');
  const walking = Boolean(walkingTo && walkingTo === expectedQrPayload);
  useEffect(() => setWalkingTo(''), [expectedQrPayload, proofCodeVerifiedAt]);
  const selectedSavedCodePreset = code.presets.find((preset) => preset.id === code.selectedPresetId) ?? null;
  const isMade = isMadeCode(expectedQrPayload);
  const isCameraBlocked = scanner.canAskAgain === false;
  const cameraFallbackTitle = isCameraBlocked ? 'Camera is blocked' : 'Camera is not ready';
  const cameraFallbackActionLabel = isCameraBlocked ? 'Open settings' : 'Allow camera';

  useEffect(() => {
    if (!scanner.isVisible) {
      setIsTorchEnabled(false);
    }
  }, [scanner.isVisible]);

  return (
    <>
      {shouldShowCameraFallback && scanner.purpose !== 'test' ? (
        <FlowPanel tone="warning">
          <Text accessibilityRole="alert" style={[TextPresets.label, { color: colors.text }]}>{cameraFallbackTitle}</Text>
          <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
            Enable camera access to scan, or check in without a code.
          </Text>
          <AppButton label={cameraFallbackActionLabel} onPress={() => void scanner.fixPermission()} size="compact" />
          <AppButton label="Just confirm for now" onPress={onUseConfirmInstead} size="compact" variant="secondary" />
        </FlowPanel>
      ) : null}
      <View style={[styles.linkModeList, { borderTopColor: colors.line }]}>
        <LinkModeTile
          glyph="scan-outline"
          label="Scan any code"
          onPress={() => void code.scan()}
          selected={linkMode === 'scan'}
        />
        <LinkModeTile
          glyph="bookmark-outline"
          label="Use saved code"
          onPress={code.openPresets}
          selected={linkMode === 'saved'}
        />
        <LinkModeTile
          glyph="print-outline"
          label="Make a code"
          onPress={code.make}
          selected={linkMode === 'make'}
        />
      </View>

      {linkMode === 'saved' ? (
        <FlowPanel>
          <FlowSectionLabel>Saved codes</FlowSectionLabel>
          {code.presets.length > 0 ? code.presets.map((preset) => {
            const isSelected = code.selectedPresetId === preset.id;

            return (
              <FlowListRow
                grouped
                key={preset.id}
                description={`${buildSavedCodeId(preset.expectedQrPayload)} · Last used ${new Date(
                  preset.lastUsedAt
                ).toLocaleDateString([], {
                  month: 'short',
                  day: 'numeric',
                })}`}
                leading={
                  <Ionicons
                    color={isSelected ? colors.success : colors.primary}
                    name={isSelected ? 'checkmark-circle' : 'bookmark-outline'}
                    size={20}
                  />
                }
                onPress={() => code.pickPreset(preset)}
                statusLabel={isSelected ? 'Selected' : 'Use'}
                statusTone={isSelected ? 'success' : 'default'}
                title={preset.label}
              />
            );
          }) : (
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              Saved codes appear after you save a checkpoint with a scanned QR code or barcode.
            </Text>
          )}
        </FlowPanel>
      ) : null}

      {scanner.isVisible ? (
        <View onLayout={event => onScannerLayout(event.nativeEvent.layout.y)}>
          <FlowPanel style={styles.scannerPanel}>
            <View style={styles.scannerHeader}>
              <View style={styles.scannerCopy}>
                <Text style={[TextPresets.label, { color: colors.text }]}>
                  {scanner.purpose === 'test' ? 'Test scan' : 'Scan any code'}
                </Text>
                <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
                  {SCANNER_DISTANCE_HINT}
                </Text>
              </View>
              <View style={styles.scannerActions}>
                {scanner.isGranted ? (
                  <AppIconButton
                    accessibilityHint={isTorchEnabled ? 'Turns the flashlight off' : 'Turns the flashlight on'}
                    accessibilityLabel={isTorchEnabled ? 'Turn flash off' : 'Turn flash on'}
                    icon={isTorchEnabled ? 'flash' : 'flash-outline'}
                    onPress={() => setIsTorchEnabled((currentValue) => !currentValue)}
                    size="compact"
                    variant="ghost"
                  />
                ) : null}
                <AppIconButton
                  accessibilityHint="Closes the camera preview"
                  accessibilityLabel="Hide scanner"
                  icon="close"
                  onPress={scanner.hide}
                  size="compact"
                  variant="ghost"
                />
              </View>
            </View>
            {scanner.isGranted ? (
              <ProofCodeCamera
                key={scanner.purpose}
                barcodeTypes={PROOF_CODE_BARCODE_TYPES}
                enableTorch={isTorchEnabled}
                onBarcodeScanned={scanner.isEnabled ? scanner.handleScan : undefined}
                style={styles.camera}
              />
            ) : null}
          </FlowPanel>
        </View>
      ) : null}

      <FlowPanel>
        {expectedQrPayload ? (
          <View style={styles.codePreview}>
            <View style={styles.codePreviewHeader}>
              <StatusPill
                label={proofCodeVerifiedAt ? 'Tested' : selectedSavedCodePreset ? 'Saved code' : 'Saved'}
                tone="success"
              />
              <AppIconButton
                accessibilityHint="Removes the linked proof code from this checkpoint"
                accessibilityLabel="Clear saved code"
                icon="trash-outline"
                onPress={code.clear}
                size="compact"
                variant="danger"
              />
            </View>
            {isMade ? (
              <>
                <MadeCodeImage payload={expectedQrPayload.trim()} />
                <Text style={[TextPresets.label, styles.stickerLabel, { color: colors.text }]}>{sticker.label}</Text>
              </>
            ) : (
              <View style={[styles.linkedCodeIcon, { backgroundColor: colors.panelMuted }]}>
                <Ionicons
                  color={colors.text}
                  name={code.codeType === 'barcode' ? 'barcode-outline' : 'qr-code-outline'}
                  size={44}
                />
              </View>
            )}
            <Text style={[styles.codeId, { color: colors.text }]}>ID: {buildSavedCodeId(expectedQrPayload)}</Text>
            <Text style={[styles.codeTimestamp, { color: colors.textSoft }]}>
              {selectedSavedCodePreset
                ? `Picked from ${selectedSavedCodePreset.label}`
                : code.capturedAt
                ? `Created ${new Date(code.capturedAt).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: 'numeric',
                    minute: '2-digit',
                  })}`
                : getLinkModeLabel(linkMode, code.codeType)}
            </Text>
            {isMade ? (
              <>
                <View style={styles.stickerActions}>
                  <AppButton
                    disabled={sticker.isPreparing}
                    icon="print-outline"
                    label="Print sticker"
                    onPress={() => void sticker.prepare('print')}
                    size="compact"
                  />
                  <AppButton
                    disabled={sticker.isPreparing}
                    icon="share-outline"
                    label="Share"
                    onPress={() => void sticker.prepare('share')}
                    size="compact"
                    variant="secondary"
                  />
                </View>
                <Text style={[TextPresets.body, styles.smallBody, styles.stickerLabel, { color: colors.textSoft }]}>
                  Stick it where the routine happens. A photo of it would scan too, so it only helps if you go to it.
                </Text>
              </>
            ) : null}
          </View>
        ) : (
          <View style={styles.emptyCodePreview}>
            <Text style={[TextPresets.label, { color: colors.text }]}>No code linked yet</Text>
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              Scan a QR code or a barcode, choose a saved one, or make your own to print.
            </Text>
            {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
          </View>
        )}
        {!expectedQrPayload ? (
          <>
            <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
              No code nearby? Any barcode works, like the one on your toothpaste. You can also make a code to print,
              or add one later.
            </Text>
            {shouldShowCameraFallback ? null : (
              // The notice above already offers it.
              <AppButton
                icon="checkmark-done-outline"
                label="Just confirm for now"
                onPress={onUseConfirmInstead}
                size="compact"
                variant="secondary"
              />
            )}
          </>
        ) : null}
      </FlowPanel>

      {expectedQrPayload.trim() ? (
        <View style={styles.testScanGroup}>
          <FlowSectionLabel>Optional practice</FlowSectionLabel>
          <FlowPanel tone="muted">
            <View style={styles.testScanRow}>
              <View style={styles.testScanCopy}>
                <Text style={[styles.testScanTitle, { color: colors.text }]}>Walk to your code</Text>
                <Text style={[styles.testScanDescription, { color: colors.textSoft }]}>
                  {walking ? 'Start where you’ll be when it goes off. Walk to the code and scan it there.'
                    : proofCodeVerifiedAt ? 'This code matched on this device.'
                    : isMade ? 'Print your sticker and place it where the routine happens.'
                    : 'Try reaching the linked code before the first run.'}
                </Text>
              </View>
              <StatusPill label={proofCodeVerifiedAt ? 'Matched' : 'Untested'} tone={proofCodeVerifiedAt ? 'success' : 'default'} />
            </View>
            {walking ? (
              <>
                <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
                  This test won’t save a checkpoint or count as a check-in.
                </Text>
                {shouldShowCameraFallback ? (
                  <>
                    <Text accessibilityRole="alert" style={[TextPresets.label, { color: colors.warning }]}>{cameraFallbackTitle}</Text>
                    <AppButton label={cameraFallbackActionLabel} onPress={() => void scanner.fixPermission()} size="compact" />
                  </>
                ) : !scanner.isVisible ? (
                  <AppButton label="Test scan" onPress={() => void code.test()} size="compact" />
                ) : null}
                <AppButton label="End practice" onPress={() => {
                  setWalkingTo('');
                  scanner.hide();
                  scanner.clearMessage();
                }} size="compact" variant="secondary" />
              </>
            ) : (
              <AppButton label={proofCodeVerifiedAt ? 'Practice again' : 'Start practice walk'} onPress={() => setWalkingTo(expectedQrPayload)} size="compact" variant="secondary" />
            )}
          </FlowPanel>
          {error ? <Text style={[styles.errorText, { color: colors.danger }]}>{error}</Text> : null}
        </View>
      ) : null}

      <Text style={[TextPresets.body, styles.smallBody, { color: colors.textSoft }]}>
        The scanned code must match this code exactly to check in.
      </Text>

      {scanner.message && !shouldShowCameraFallback ? (
        <Text style={[TextPresets.body, styles.scannerMessage, { color: scanner.isGranted ? colors.textSoft : colors.danger }]}>
          {scanner.message}
        </Text>
      ) : null}
    </>
  );
}

function LinkModeTile({
  glyph,
  label,
  onPress,
  selected,
}: {
  glyph: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  selected: boolean;
}) {
  const colors = getAppColors(useColorScheme());

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => {
        haptics.selection();
        onPress();
      }}
      style={({ pressed }) => [styles.linkModeRow, { borderBottomColor: colors.line }, pressed && styles.pressed]}>
      <Ionicons color={colors.text} name={glyph} size={22} />
      <Text style={[styles.linkModeLabel, { color: colors.text, fontWeight: selected ? '600' : '500' }]}>{label}</Text>
      {selected ? <Plot size={16} status="cleared" /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  linkModeLabel: {
    ...TextPresets.label,
    flex: 1,
    fontSize: 17,
    letterSpacing: -0.2,
    lineHeight: 23,
  },
  linkModeList: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  linkModeRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: Spacing.lg,
    minHeight: 60,
    paddingVertical: Spacing.md,
  },
  scannerPanel: {
    gap: Spacing.md,
  },
  scannerHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
    justifyContent: 'space-between',
  },
  scannerCopy: {
    flex: 1,
    gap: 2,
  },
  scannerActions: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  camera: {
    borderRadius: Radius.lg,
    height: 320,
    overflow: 'hidden',
    width: '100%',
  },
  codePreview: {
    alignItems: 'center',
    gap: Spacing.sm,
  },
  codePreviewHeader: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  emptyCodePreview: {
    gap: Spacing.xs,
  },
  stickerLabel: {
    textAlign: 'center',
  },
  stickerActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    justifyContent: 'center',
    marginTop: 4,
  },
  linkedCodeIcon: {
    alignItems: 'center',
    borderRadius: Radius.md,
    height: 96,
    justifyContent: 'center',
    width: 96,
  },
  codeId: {
    fontFamily: Fonts.sans,
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 20,
  },
  codeTimestamp: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
  },
  testScanGroup: {
    gap: 7,
  },
  testScanRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: Spacing.md,
  },
  testScanCopy: {
    flex: 1,
    gap: 1,
    minWidth: 0,
  },
  testScanTitle: {
    ...TextPresets.label,
    flexShrink: 1,
    fontSize: 17,
    lineHeight: 22,
  },
  testScanDescription: {
    ...TextPresets.body,
    flexShrink: 1,
    fontSize: 14,
    lineHeight: 19,
  },
  smallBody: {
    fontSize: 15,
    lineHeight: 21,
  },
  scannerMessage: {
    fontSize: 14,
    lineHeight: 19,
  },
  errorText: {
    ...TextPresets.body,
    fontSize: 14,
    lineHeight: 19,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
