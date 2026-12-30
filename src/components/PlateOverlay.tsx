import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { LivePlateOverlayItem, ScanMode } from '@/src/anpr/types';
import { Colors } from '@/src/theme/colors';

interface PlateOverlayProps {
  items: LivePlateOverlayItem[];
  scanMode: ScanMode;
  paused: boolean;
  hideGuide?: boolean;
}

export function PlateOverlay({
  items,
  scanMode,
  paused,
  hideGuide = false,
}: PlateOverlayProps) {
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {!paused && !hideGuide && scanMode === 'car' ? (
        <View style={styles.carGuide}>
          <View style={[styles.corner, styles.tl]} />
          <View style={[styles.corner, styles.tr]} />
          <View style={[styles.corner, styles.bl]} />
          <View style={[styles.corner, styles.br]} />
          <Text style={styles.guideLabel}>BIL-LÄGE · AVSÖKNINGSZON</Text>
        </View>
      ) : null}

      {!paused && !hideGuide && scanMode === 'handheld' ? (
        <View style={styles.handheldGuide}>
          <View style={[styles.corner, styles.tl, styles.accentCorner]} />
          <View style={[styles.corner, styles.tr, styles.accentCorner]} />
          <View style={[styles.corner, styles.bl, styles.accentCorner]} />
          <View style={[styles.corner, styles.br, styles.accentCorner]} />
          <Text style={styles.guideLabel}>RIKTA MOT SKYLT</Text>
        </View>
      ) : null}

      {items.map((item) => {
        const isRed = item.isEmergency || item.isWatchlisted;
        const borderColor = isRed
          ? Colors.red
          : item.confirmed
            ? Colors.green
            : Colors.amber;
        const fillBg = isRed
          ? 'rgba(239, 68, 68, 0.26)'
          : item.confirmed
            ? 'rgba(34, 197, 94, 0.16)'
            : 'rgba(245, 158, 11, 0.15)';
        const tagTextColor = isRed ? '#FFFFFF' : '#090D12';

        let labelText: string;
        if (item.isMarkingOnly) {
          labelText = `UTRYCKNING · ${item.emergencyLabel ?? 'Fordon'}`;
        } else if (item.isEmergency) {
          labelText = `${item.formatted} · UTRYCKNING (${item.emergencyLabel ?? 'Fordon'})`;
        } else if (item.isWatchlisted && item.watchlistLabel) {
          labelText = `${item.formatted} · ${item.watchlistLabel}`;
        } else if (!item.confirmed) {
          labelText = `${item.formatted} (${item.votes}/${item.requiredVotes})`;
        } else {
          labelText = item.formatted;
        }

        const topPct = Math.max(4, Math.min(88, item.box.y * 100));
        const leftPct = Math.max(2, Math.min(88, item.box.x * 100));
        const widthPct = Math.max(12, Math.min(96 - leftPct, item.box.width * 100));
        const heightPct = Math.max(5, Math.min(92 - topPct, item.box.height * 100));

        return (
          <View
            key={item.id}
            style={[
              styles.box,
              {
                top: `${topPct}%`,
                left: `${leftPct}%`,
                width: `${widthPct}%`,
                height: `${heightPct}%`,
                borderColor,
                borderWidth: isRed ? 3 : 2.5,
                backgroundColor: fillBg,
              },
            ]}
          >
            <View
              style={[
                styles.tag,
                { backgroundColor: borderColor },
                topPct < 10 ? styles.tagBelow : styles.tagAbove,
              ]}
            >
              <Text
                style={[styles.tagText, { color: tagTextColor }]}
                numberOfLines={1}
              >
                {labelText}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  carGuide: {
    position: 'absolute',
    left: '6%',
    right: '6%',
    top: '28%',
    bottom: '28%',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.18)',
    borderStyle: 'dashed',
    borderRadius: 10,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 6,
  },
  handheldGuide: {
    position: 'absolute',
    left: '14%',
    right: '14%',
    top: '34%',
    bottom: '34%',
    borderRadius: 12,
    justifyContent: 'flex-end',
    alignItems: 'center',
    paddingBottom: 8,
  },
  corner: {
    position: 'absolute',
    width: 22,
    height: 22,
    borderColor: 'rgba(255,255,255,0.65)',
  },
  accentCorner: {
    borderColor: Colors.accent,
  },
  tl: { top: -1, left: -1, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 8 },
  tr: { top: -1, right: -1, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 8 },
  bl: { bottom: -1, left: -1, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 8 },
  br: { bottom: -1, right: -1, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 8 },
  guideLabel: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 10,
    fontWeight: '700',
    letterSpacing: 1.2,
    backgroundColor: 'rgba(9,13,18,0.55)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 4,
    overflow: 'hidden',
  },
  box: {
    position: 'absolute',
    borderRadius: 6,
  },
  tag: {
    position: 'absolute',
    left: -2,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 4,
    maxWidth: 280,
  },
  tagAbove: {
    top: -25,
  },
  tagBelow: {
    bottom: -25,
  },
  tagText: {
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
});
