import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  formatSwedishPlate,
  isValidMilitaryPlate,
  normalizePlateInput,
} from '@/src/anpr/swedishPlate';
import { Colors } from '@/src/theme/colors';

interface SwedishPlateBadgeProps {
  plate: string;
  size?: 'sm' | 'md' | 'lg';
  watchlisted?: boolean;
  alert?: boolean;
  military?: boolean;
}

export function SwedishPlateBadge({
  plate,
  size = 'md',
  watchlisted = false,
  alert = false,
  military = false,
}: SwedishPlateBadgeProps) {
  const normalized = normalizePlateInput(plate);
  const isMilitary = military || isValidMilitaryPlate(normalized);
  const isRed = watchlisted || alert;
  const formatted = formatSwedishPlate(plate);
  const dims =
    size === 'sm'
      ? { height: 26, strip: 14, font: 13, padH: 7, sFont: 9 }
      : size === 'lg'
        ? { height: 42, strip: 22, font: 22, padH: 12, sFont: 13 }
        : { height: 32, strip: 17, font: 16, padH: 9, sFont: 10 };

  return (
    <View
      style={[
        styles.container,
        { height: dims.height },
        isMilitary && styles.militaryContainer,
        isRed && styles.alertBorder,
      ]}
    >
      {!isMilitary ? (
        <View style={[styles.euStrip, { width: dims.strip }]}>
          <Text style={[styles.euText, { fontSize: dims.sFont }]}>S</Text>
        </View>
      ) : null}
      <View
        style={[
          styles.plateBody,
          { paddingHorizontal: dims.padH },
          isMilitary && styles.militaryBody,
        ]}
      >
        <Text
          style={[
            styles.plateText,
            { fontSize: dims.font },
            isMilitary && styles.militaryText,
            isRed && !isMilitary && styles.alertText,
          ]}
          numberOfLines={1}
        >
          {formatted || '--- ---'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    borderRadius: 5,
    overflow: 'hidden',
    backgroundColor: Colors.plateWhite,
    borderWidth: 1.5,
    borderColor: '#0F172A',
  },
  militaryContainer: {
    backgroundColor: '#111827',
    borderColor: '#FACC15',
  },
  alertBorder: {
    borderColor: Colors.red,
    borderWidth: 2,
    shadowColor: Colors.red,
    shadowOpacity: 0.75,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
    elevation: 6,
  },
  euStrip: {
    backgroundColor: Colors.euBlue,
    alignItems: 'center',
    justifyContent: 'flex-end',
    paddingBottom: 3,
  },
  euText: {
    color: '#FFFFFF',
    fontWeight: '800',
    letterSpacing: 0.2,
  },
  plateBody: {
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.plateWhite,
  },
  militaryBody: {
    backgroundColor: '#111827',
  },
  plateText: {
    color: Colors.plateText,
    fontWeight: '800',
    letterSpacing: 1.4,
    fontVariant: ['tabular-nums'],
  },
  militaryText: {
    color: '#FACC15',
  },
  alertText: {
    color: '#991B1B',
  },
});
