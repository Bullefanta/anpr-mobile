import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { useAnpr } from '@/src/context/AnprContext';
import { triggerWatchlistAlert } from '@/src/services/alertService';
import { Colors } from '@/src/theme/colors';

const COOLDOWN_OPTIONS = [10, 30, 60, 120] as const;
const VOTE_OPTIONS = [1, 2, 3, 4] as const;
const EV_OPTIONS = [-1.0, -0.7, -0.3, 0] as const;

export default function SettingsScreen() {
  const { settings, detections, updateSettings, clearAllHistory } = useAnpr();

  const confirmClearHistory = () => {
    Alert.alert(
      'Rensa all historik?',
      `Detta tar bort ${detections.length} sparade avläsningar och alla skyltbilder permanent.`,
      [
        { text: 'Avbryt', style: 'cancel' },
        {
          text: 'Rensa allt',
          style: 'destructive',
          onPress: () => {
            clearAllHistory().catch(() => {});
          },
        },
      ]
    );
  };

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      {/* Detection tuning */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>IGENKÄNNING & RÖSTNING</Text>

        <View style={styles.rowBlock}>
          <Text style={styles.label}>Cooldown per skylt (undvik dubbletter)</Text>
          <View style={styles.chipRow}>
            {COOLDOWN_OPTIONS.map((sec) => (
              <Pressable
                key={sec}
                style={[
                  styles.chip,
                  settings.cooldownSeconds === sec && styles.chipActive,
                ]}
                onPress={() => updateSettings({ cooldownSeconds: sec })}
              >
                <Text
                  style={[
                    styles.chipText,
                    settings.cooldownSeconds === sec && styles.chipTextActive,
                  ]}
                >
                  {sec}s
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.rowBlock}>
          <Text style={styles.label}>Bekräftelse i Bil-läge (bildrutor)</Text>
          <View style={styles.chipRow}>
            {VOTE_OPTIONS.map((v) => (
              <Pressable
                key={v}
                style={[
                  styles.chip,
                  settings.carMinVotes === v && styles.chipActive,
                ]}
                onPress={() => updateSettings({ carMinVotes: v })}
              >
                <Text
                  style={[
                    styles.chipText,
                    settings.carMinVotes === v && styles.chipTextActive,
                  ]}
                >
                  {v} st
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.rowBlock}>
          <Text style={styles.label}>Bekräftelse i Handhållet läge (bildrutor)</Text>
          <View style={styles.chipRow}>
            {VOTE_OPTIONS.map((v) => (
              <Pressable
                key={v}
                style={[
                  styles.chip,
                  settings.handheldMinVotes === v && styles.chipActive,
                ]}
                onPress={() => updateSettings({ handheldMinVotes: v })}
              >
                <Text
                  style={[
                    styles.chipText,
                    settings.handheldMinVotes === v && styles.chipTextActive,
                  ]}
                >
                  {v} st
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.rowBlock}>
          <Text style={styles.label}>Standardexponering i Bil-läge</Text>
          <View style={styles.chipRow}>
            {EV_OPTIONS.map((ev) => (
              <Pressable
                key={ev}
                style={[
                  styles.chip,
                  settings.carExposureEv === ev && styles.chipActive,
                ]}
                onPress={() => updateSettings({ carExposureEv: ev })}
              >
                <Text
                  style={[
                    styles.chipText,
                    settings.carExposureEv === ev && styles.chipTextActive,
                  ]}
                >
                  {ev === 0 ? '0 EV' : `${ev.toFixed(1)} EV`}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.label}>Markera utryckningsfordon i rött</Text>
            <Text style={styles.subLabel}>
              Markerar POLIS, AMBULANS, RÄDDNINGSTJÄNST, TULLVERKET,
              KUSTBEVAKNINGEN, ORDNINGSVAKT, FÖRSVARSMAKTEN, svenska
              militärskyltar (6 siffror) samt bevakade utryckningsfordon i rött.
            </Text>
          </View>
          <Switch
            value={settings.detectEmergencyVehicles}
            onValueChange={(val) =>
              updateSettings({ detectEmergencyVehicles: val })
            }
            trackColor={{ false: Colors.surfaceElevated, true: Colors.redDim }}
            thumbColor={
              settings.detectEmergencyVehicles ? Colors.red : Colors.textSubtle
            }
          />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.label}>Tillåt personliga skyltar</Text>
            <Text style={styles.subLabel}>
              Godkänner även 2–7 tecken utanför standardformatet ABC 123.
            </Text>
          </View>
          <Switch
            value={settings.allowCustomPlates}
            onValueChange={(val) => updateSettings({ allowCustomPlates: val })}
            trackColor={{ false: Colors.surfaceElevated, true: Colors.accentDim }}
            thumbColor={settings.allowCustomPlates ? Colors.accent : Colors.textSubtle}
          />
        </View>
      </View>

      {/* Storage & Alerts */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>LAGRING & LARM</Text>

        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.label}>Spara beskuren skyltbild</Text>
            <Text style={styles.subLabel}>
              Sparar en komprimerad bild av skylten tillsammans med varje läsning.
            </Text>
          </View>
          <Switch
            value={settings.saveImage}
            onValueChange={(val) => updateSettings({ saveImage: val })}
            trackColor={{ false: Colors.surfaceElevated, true: Colors.accentDim }}
            thumbColor={settings.saveImage ? Colors.accent : Colors.textSubtle}
          />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.label}>Ljudlarm vid bevakningsträff</Text>
            <Text style={styles.subLabel}>Offline-signal även i tyst läge.</Text>
          </View>
          <Switch
            value={settings.soundAlertEnabled}
            onValueChange={(val) => updateSettings({ soundAlertEnabled: val })}
            trackColor={{ false: Colors.surfaceElevated, true: Colors.redDim }}
            thumbColor={settings.soundAlertEnabled ? Colors.red : Colors.textSubtle}
          />
        </View>

        <View style={styles.switchRow}>
          <View style={styles.switchTextWrap}>
            <Text style={styles.label}>Vibrationslarm</Text>
            <Text style={styles.subLabel}>Haptisk varning vid bevakningsträff.</Text>
          </View>
          <Switch
            value={settings.hapticAlertEnabled}
            onValueChange={(val) => updateSettings({ hapticAlertEnabled: val })}
            trackColor={{ false: Colors.surfaceElevated, true: Colors.redDim }}
            thumbColor={settings.hapticAlertEnabled ? Colors.red : Colors.textSubtle}
          />
        </View>

        <Pressable
          style={styles.testBtn}
          onPress={() =>
            triggerWatchlistAlert({
              soundEnabled: settings.soundAlertEnabled,
              hapticEnabled: settings.hapticAlertEnabled,
            })
          }
        >
          <Ionicons name="volume-high-outline" size={16} color={Colors.accent} />
          <Text style={styles.testBtnText}>Testa larmljud & vibration</Text>
        </Pressable>
      </View>

      {/* Data management */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>DATA</Text>
        <Pressable style={styles.dangerBtn} onPress={confirmClearHistory}>
          <Ionicons name="trash-outline" size={16} color={Colors.red} />
          <Text style={styles.dangerBtnText}>
            Rensa all historik ({detections.length} st)
          </Text>
        </Pressable>
      </View>

      {/* EAS Build info card */}
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>BYGGA TILL IPHONE (WINDOWS → EAS)</Text>
        <Text style={styles.guideText}>
          Live-kamera med VisionCamera v5 + ML Kit fungerar på fysisk iPhone
          (inte i Expo Go eller arm64-simulator). Kör i projektmappen:
        </Text>
        <View style={styles.codeBox}>
          <Text style={styles.codeText}>npm install -g eas-cli</Text>
          <Text style={styles.codeText}>eas login</Text>
          <Text style={styles.codeText}>eas device:create</Text>
          <Text style={styles.codeText}>
            eas build --profile development --platform ios
          </Text>
        </View>
        <Text style={styles.guideHint}>
          Kräver ett Apple Developer-konto (99 USD/år) för installation på
          fysisk iPhone via molnbygge.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  content: {
    padding: 14,
    gap: 14,
    paddingBottom: 32,
  },
  section: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 14,
    gap: 14,
  },
  sectionTitle: {
    color: Colors.textSubtle,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.2,
  },
  rowBlock: {
    gap: 8,
  },
  label: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  subLabel: {
    color: Colors.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.bg,
  },
  chipActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  chipText: {
    color: Colors.textMuted,
    fontSize: 13,
    fontWeight: '700',
  },
  chipTextActive: {
    color: '#090D12',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  switchTextWrap: {
    flex: 1,
    gap: 2,
  },
  testBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.accent,
    backgroundColor: Colors.accentDim,
  },
  testBtnText: {
    color: Colors.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  dangerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.red,
    backgroundColor: Colors.redDim,
  },
  dangerBtnText: {
    color: Colors.red,
    fontSize: 13,
    fontWeight: '700',
  },
  guideText: {
    color: Colors.textMuted,
    fontSize: 13,
    lineHeight: 19,
  },
  codeBox: {
    backgroundColor: Colors.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    gap: 4,
  },
  codeText: {
    color: Colors.green,
    fontSize: 12,
    fontFamily: 'monospace',
  },
  guideHint: {
    color: Colors.textSubtle,
    fontSize: 11,
    lineHeight: 16,
  },
});
