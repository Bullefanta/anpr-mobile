import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  getEmergencyLabel,
  isEmergencyCategory,
} from '@/src/anpr/emergencyVehicle';
import {
  isValidMilitaryPlate,
  isValidSwedishPlate,
  normalizePlateInput,
} from '@/src/anpr/swedishPlate';
import type { WatchlistCategory, WatchlistEntry } from '@/src/anpr/types';
import { SwedishPlateBadge } from '@/src/components/SwedishPlateBadge';
import { useAnpr } from '@/src/context/AnprContext';
import { Colors } from '@/src/theme/colors';

const CATEGORY_OPTIONS: { value: WatchlistCategory; label: string }[] = [
  { value: 'general', label: 'Vanlig' },
  { value: 'police', label: 'Polis' },
  { value: 'ambulance', label: 'Ambulans' },
  { value: 'fire', label: 'Räddningstjänst' },
  { value: 'customs', label: 'Tullverket' },
  { value: 'coastguard', label: 'Kustbevakningen' },
  { value: 'guard', label: 'Ordningsvakt' },
  { value: 'military', label: 'Försvarsmakten' },
];

export default function WatchlistScreen() {
  const {
    watchlist,
    addWatchlistItem,
    removeWatchlistItem,
    setWatchlistAlertEnabled,
  } = useAnpr();

  const [plateInput, setPlateInput] = useState('');
  const [labelInput, setLabelInput] = useState('');
  const [notesInput, setNotesInput] = useState('');
  const [category, setCategory] = useState<WatchlistCategory>('general');
  const [alertEnabled, setAlertEnabled] = useState(true);

  const normalized = useMemo(
    () => normalizePlateInput(plateInput),
    [plateInput]
  );
  const validSwedish = isValidSwedishPlate(normalized);
  const validMilitary = isValidMilitaryPlate(normalized);

  const handleSelectCategory = (next: WatchlistCategory) => {
    setCategory(next);
    if (!labelInput.trim() && isEmergencyCategory(next)) {
      setLabelInput(getEmergencyLabel(next));
    }
  };

  const handleAdd = async () => {
    if (normalized.length < 2) {
      Alert.alert('Ogiltigt regnummer', 'Ange minst 2 tecken.');
      return;
    }
    const defaultLabel = isEmergencyCategory(category)
      ? getEmergencyLabel(category)
      : 'Bevakad';
    await addWatchlistItem({
      plate: normalized,
      label: labelInput.trim() || defaultLabel,
      notes: notesInput.trim(),
      category,
      alertEnabled,
    });
    setPlateInput('');
    setLabelInput('');
    setNotesInput('');
    setCategory('general');
    setAlertEnabled(true);
  };

  const renderItem = ({ item }: { item: WatchlistEntry }) => {
    const emergency = isEmergencyCategory(item.category);
    return (
      <View style={[styles.card, emergency && styles.cardEmergency]}>
        <View style={styles.cardTop}>
          <SwedishPlateBadge plate={item.plate} size="md" watchlisted />
          <View style={styles.cardRight}>
            <Text style={styles.alarmLabel}>Larm</Text>
            <Switch
              value={item.alertEnabled}
              onValueChange={(val) => setWatchlistAlertEnabled(item.id, val)}
              trackColor={{ false: Colors.surfaceElevated, true: Colors.redDim }}
              thumbColor={item.alertEnabled ? Colors.red : Colors.textSubtle}
            />
            <Pressable
              style={styles.deleteBtn}
              onPress={() => removeWatchlistItem(item.id)}
            >
              <Ionicons name="trash-outline" size={18} color={Colors.red} />
            </Pressable>
          </View>
        </View>

        <View style={styles.cardInfo}>
          <View style={styles.labelRow}>
            <Text style={styles.itemLabel}>{item.label}</Text>
            {isEmergencyCategory(item.category) ? (
              <View style={styles.emergencyChip}>
                <Text style={styles.emergencyChipText}>
                  UTRYCKNING · {getEmergencyLabel(item.category)}
                </Text>
              </View>
            ) : null}
          </View>
          {item.notes ? <Text style={styles.itemNotes}>{item.notes}</Text> : null}
        </View>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView
      style={styles.container}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <View style={styles.formCard}>
        <Text style={styles.formTitle}>Lägg till bevakat regnummer</Text>

        <View style={styles.previewRow}>
          <TextInput
            style={[styles.input, styles.plateInput]}
            placeholder="t.ex. ABC 123"
            placeholderTextColor={Colors.textSubtle}
            value={plateInput}
            onChangeText={setPlateInput}
            autoCapitalize="characters"
            autoCorrect={false}
            maxLength={10}
          />
          <SwedishPlateBadge
            plate={normalized || 'ABC123'}
            size="md"
            watchlisted={normalized.length > 0}
          />
        </View>

        {normalized.length >= 3 ? (
          <Text
            style={[
              styles.validationText,
              {
                color:
                  validSwedish || validMilitary ? Colors.green : Colors.amber,
              },
            ]}
          >
            {validSwedish
              ? 'Giltigt svenskt format'
              : validMilitary
                ? 'Giltig svensk militärskylt (6 siffror)'
                : 'Avviker från standardformat (sparas som personlig/specialskylt)'}
          </Text>
        ) : null}

        <View style={styles.categoryRow}>
          {CATEGORY_OPTIONS.map((opt) => {
            const active = category === opt.value;
            const isEm = isEmergencyCategory(opt.value);
            return (
              <Pressable
                key={opt.value}
                style={[
                  styles.categoryPill,
                  active && (isEm ? styles.categoryPillRed : styles.categoryPillActive),
                ]}
                onPress={() => handleSelectCategory(opt.value)}
              >
                <Text
                  style={[
                    styles.categoryText,
                    active && (isEm ? styles.categoryTextWhite : styles.categoryTextDark),
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        <TextInput
          style={styles.input}
          placeholder="Etikett (t.ex. Företagsbil, Polis, Ambulans)"
          placeholderTextColor={Colors.textSubtle}
          value={labelInput}
          onChangeText={setLabelInput}
        />

        <TextInput
          style={[styles.input, styles.notesInput]}
          placeholder="Anteckning (valfritt)"
          placeholderTextColor={Colors.textSubtle}
          value={notesInput}
          onChangeText={setNotesInput}
          multiline
        />

        <View style={styles.formFooter}>
          <View style={styles.switchRow}>
            <Ionicons
              name={alertEnabled ? 'notifications' : 'notifications-off-outline'}
              size={18}
              color={alertEnabled ? Colors.red : Colors.textSubtle}
            />
            <Text style={styles.switchLabel}>Ljud & vibrationslarm</Text>
            <Switch
              value={alertEnabled}
              onValueChange={setAlertEnabled}
              trackColor={{ false: Colors.surfaceElevated, true: Colors.redDim }}
              thumbColor={alertEnabled ? Colors.red : Colors.textSubtle}
            />
          </View>

          <Pressable style={styles.addBtn} onPress={handleAdd}>
            <Ionicons name="add" size={18} color="#090D12" />
            <Text style={styles.addBtnText}>Lägg till</Text>
          </Pressable>
        </View>
      </View>

      <FlatList
        data={watchlist}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons
              name="shield-checkmark-outline"
              size={44}
              color={Colors.textSubtle}
            />
            <Text style={styles.emptyTitle}>Bevakningslistan är tom</Text>
            <Text style={styles.emptyBody}>
              Lägg till regnummer ovan för att få röd ruta, ljud och
              vibrationslarm direkt vid träff.
            </Text>
          </View>
        }
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  formCard: {
    backgroundColor: Colors.surface,
    padding: 14,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    gap: 10,
  },
  formTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  input: {
    backgroundColor: Colors.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: Colors.text,
    fontSize: 14,
  },
  plateInput: {
    flex: 1,
    fontWeight: '700',
    letterSpacing: 1,
  },
  notesInput: {
    minHeight: 42,
  },
  validationText: {
    fontSize: 11,
    fontWeight: '600',
  },
  formFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  switchLabel: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.accent,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
  },
  addBtnText: {
    color: '#090D12',
    fontSize: 14,
    fontWeight: '800',
  },
  listContent: {
    padding: 12,
    gap: 10,
    flexGrow: 1,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    padding: 12,
    gap: 8,
  },
  cardEmergency: {
    borderColor: Colors.red,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  categoryRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  categoryPill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.bg,
  },
  categoryPillActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  categoryPillRed: {
    backgroundColor: Colors.red,
    borderColor: Colors.red,
  },
  categoryText: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  categoryTextDark: {
    color: '#090D12',
  },
  categoryTextWhite: {
    color: '#FFFFFF',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  emergencyChip: {
    backgroundColor: Colors.red,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  emergencyChipText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  alarmLabel: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  deleteBtn: {
    padding: 6,
  },
  cardInfo: {
    gap: 2,
  },
  itemLabel: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  itemNotes: {
    color: Colors.textMuted,
    fontSize: 12,
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 8,
  },
  emptyTitle: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  emptyBody: {
    color: Colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
});
