import { Ionicons } from '@expo/vector-icons';
import React, { useMemo, useState } from 'react';
import {
  Alert,
  FlatList,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { getEmergencyLabel } from '@/src/anpr/emergencyVehicle';
import type { PlateRecord } from '@/src/anpr/types';
import { SwedishPlateBadge } from '@/src/components/SwedishPlateBadge';
import { useAnpr } from '@/src/context/AnprContext';
import { exportDetections } from '@/src/services/exportService';
import { Colors } from '@/src/theme/colors';

export default function HistoryScreen() {
  const { detections, deleteDetectionById } = useAnpr();
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'emergency' | 'watchlist'>('all');
  const [exporting, setExporting] = useState(false);

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase().replace(/\s+/g, '');
    return detections.filter((item) => {
      if (filterMode === 'watchlist' && !item.watchlistMatch) return false;
      if (filterMode === 'emergency' && !item.isEmergency) return false;
      if (!q) return true;
      return (
        item.plate.includes(q) ||
        item.formattedPlate.replace(/\s+/g, '').includes(q) ||
        (item.watchlistLabel?.toUpperCase().includes(query.trim().toUpperCase()) ??
          false) ||
        (item.emergencyType?.toUpperCase().includes(query.trim().toUpperCase()) ??
          false)
      );
    });
  }, [detections, query, filterMode]);

  const handleExport = async (format: 'csv' | 'json') => {
    if (filtered.length === 0) {
      Alert.alert('Ingen historik', 'Det finns inga avläsningar att exportera.');
      return;
    }
    setExporting(true);
    try {
      const result = await exportDetections(filtered, format);
      if (!result.shared) {
        Alert.alert(
          'Export klar',
          `Filen sparades lokalt:\n${result.uri}`
        );
      }
    } catch (err) {
      Alert.alert('Export misslyckades', String(err));
    } finally {
      setExporting(false);
    }
  };

  const openMaps = (lat: number, lng: number, label: string) => {
    const encodedLabel = encodeURIComponent(label);
    const url =
      Platform.OS === 'ios'
        ? `maps://?q=${encodedLabel}&ll=${lat},${lng}`
        : `https://maps.google.com/?q=${lat},${lng}`;
    Linking.openURL(url).catch(() => {
      Linking.openURL(`https://maps.apple.com/?ll=${lat},${lng}&q=${encodedLabel}`).catch(
        () => {}
      );
    });
  };

  const renderItem = ({ item }: { item: PlateRecord }) => {
    const hasCoords = item.latitude !== null && item.longitude !== null;
    const dateText = new Date(item.detectedAt).toLocaleString('sv-SE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });

    const isRed = item.isEmergency || item.watchlistMatch;
    return (
      <View
        style={[
          styles.card,
          isRed && styles.cardWatchlist,
        ]}
      >
        <View style={styles.cardTop}>
          {item.imageUri ? (
            <Image
              source={{ uri: item.imageUri }}
              style={styles.thumbnail}
              resizeMode="cover"
            />
          ) : (
            <View style={styles.thumbnailPlaceholder}>
              <Ionicons name="image-outline" size={20} color={Colors.textSubtle} />
            </View>
          )}

          <View style={styles.cardMain}>
            <View style={styles.badgeRow}>
              <SwedishPlateBadge
                plate={item.plate}
                size="md"
                watchlisted={item.watchlistMatch}
                alert={item.isEmergency}
              />
              {item.isEmergency ? (
                <View style={styles.watchChip}>
                  <Text style={styles.watchChipText} numberOfLines={1}>
                    UTRYCKNING ·{' '}
                    {item.emergencyType
                      ? getEmergencyLabel(item.emergencyType)
                      : 'Fordon'}
                  </Text>
                </View>
              ) : null}
              {item.watchlistMatch && !item.isEmergency ? (
                <View style={styles.watchChip}>
                  <Text style={styles.watchChipText} numberOfLines={1}>
                    {item.watchlistLabel || 'Bevakad'}
                  </Text>
                </View>
              ) : null}
            </View>

            <Text style={styles.metaText}>{dateText}</Text>

            <View style={styles.chipsRow}>
              <View style={styles.metaChip}>
                <Ionicons
                  name={item.scanMode === 'car' ? 'car-outline' : 'hand-left-outline'}
                  size={12}
                  color={Colors.textMuted}
                />
                <Text style={styles.metaChipText}>
                  {item.scanMode === 'car' ? 'Bil' : 'Handhållet'}
                </Text>
              </View>

              <View style={styles.metaChip}>
                <Text style={styles.metaChipText}>
                  {Math.round(item.confidence * 100)}%
                </Text>
              </View>

              {item.speedKmh !== null ? (
                <View style={styles.metaChip}>
                  <Text style={styles.metaChipText}>{item.speedKmh} km/h</Text>
                </View>
              ) : null}
            </View>
          </View>
        </View>

        <View style={styles.cardActions}>
          {hasCoords ? (
            <Pressable
              style={styles.actionBtn}
              onPress={() =>
                openMaps(item.latitude!, item.longitude!, item.formattedPlate)
              }
            >
              <Ionicons name="map-outline" size={14} color={Colors.accent} />
              <Text style={styles.actionBtnText}>
                {item.latitude!.toFixed(4)}, {item.longitude!.toFixed(4)}
              </Text>
            </Pressable>
          ) : (
            <Text style={styles.noGpsText}>Ingen GPS-position</Text>
          )}

          <Pressable
            style={styles.deleteBtn}
            onPress={() => deleteDetectionById(item.id)}
          >
            <Ionicons name="trash-outline" size={16} color={Colors.red} />
          </Pressable>
        </View>
      </View>
    );
  };

  return (
    <View style={styles.container}>
      {/* Search + filter + export bar */}
      <View style={styles.headerPanel}>
        <View style={styles.searchWrap}>
          <Ionicons name="search" size={16} color={Colors.textSubtle} />
          <TextInput
            style={styles.searchInput}
            placeholder="Sök regnummer eller etikett..."
            placeholderTextColor={Colors.textSubtle}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="characters"
            autoCorrect={false}
          />
          {query.length > 0 ? (
            <Pressable onPress={() => setQuery('')}>
              <Ionicons name="close-circle" size={16} color={Colors.textSubtle} />
            </Pressable>
          ) : null}
        </View>

        <View style={styles.toolbarRow}>
          <View style={styles.filterRow}>
            <Pressable
              style={[
                styles.filterPill,
                filterMode === 'all' && styles.filterPillActive,
              ]}
              onPress={() => setFilterMode('all')}
            >
              <Text
                style={[
                  styles.filterText,
                  filterMode === 'all' && styles.filterTextActive,
                ]}
              >
                Alla ({detections.length})
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.filterPill,
                filterMode === 'emergency' && styles.filterPillRed,
              ]}
              onPress={() => setFilterMode('emergency')}
            >
              <Text
                style={[
                  styles.filterText,
                  filterMode === 'emergency' && styles.filterTextWhite,
                ]}
              >
                Utryckning
              </Text>
            </Pressable>
            <Pressable
              style={[
                styles.filterPill,
                filterMode === 'watchlist' && styles.filterPillRed,
              ]}
              onPress={() => setFilterMode('watchlist')}
            >
              <Text
                style={[
                  styles.filterText,
                  filterMode === 'watchlist' && styles.filterTextWhite,
                ]}
              >
                Bevakning
              </Text>
            </Pressable>
          </View>

          <View style={styles.exportRow}>
            <Pressable
              style={styles.exportBtn}
              disabled={exporting}
              onPress={() => handleExport('csv')}
            >
              <Ionicons name="download-outline" size={13} color={Colors.accent} />
              <Text style={styles.exportText}>CSV</Text>
            </Pressable>
            <Pressable
              style={styles.exportBtn}
              disabled={exporting}
              onPress={() => handleExport('json')}
            >
              <Ionicons name="code-slash-outline" size={13} color={Colors.accent} />
              <Text style={styles.exportText}>JSON</Text>
            </Pressable>
          </View>
        </View>
      </View>

      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        renderItem={renderItem}
        contentContainerStyle={styles.listContent}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Ionicons name="car-outline" size={44} color={Colors.textSubtle} />
            <Text style={styles.emptyTitle}>Inga avläsningar hittades</Text>
            <Text style={styles.emptyBody}>
              Gå till fliken Skanna för att läsa av registreringsskyltar.
            </Text>
          </View>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  headerPanel: {
    padding: 12,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
    gap: 10,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: Colors.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    height: 40,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    color: Colors.text,
    fontSize: 14,
  },
  toolbarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 6,
  },
  filterPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: Colors.border,
    backgroundColor: Colors.bg,
  },
  filterPillActive: {
    backgroundColor: Colors.accent,
    borderColor: Colors.accent,
  },
  filterPillRed: {
    backgroundColor: Colors.red,
    borderColor: Colors.red,
  },
  filterText: {
    color: Colors.textMuted,
    fontSize: 12,
    fontWeight: '700',
  },
  filterTextActive: {
    color: '#090D12',
  },
  filterTextWhite: {
    color: '#FFFFFF',
  },
  exportRow: {
    flexDirection: 'row',
    gap: 6,
  },
  exportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: Colors.accentDim,
    borderWidth: 1,
    borderColor: Colors.accent,
  },
  exportText: {
    color: Colors.accent,
    fontSize: 11,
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
    gap: 10,
  },
  cardWatchlist: {
    borderColor: Colors.red,
    backgroundColor: 'rgba(239, 68, 68, 0.08)',
  },
  cardTop: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
  },
  thumbnail: {
    width: 78,
    height: 52,
    borderRadius: 8,
    backgroundColor: Colors.bg,
  },
  thumbnailPlaceholder: {
    width: 78,
    height: 52,
    borderRadius: 8,
    backgroundColor: Colors.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cardMain: {
    flex: 1,
    gap: 5,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  watchChip: {
    backgroundColor: Colors.red,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
    maxWidth: 130,
  },
  watchChipText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  metaText: {
    color: Colors.textMuted,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  chipsRow: {
    flexDirection: 'row',
    gap: 6,
    flexWrap: 'wrap',
  },
  metaChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: Colors.surfaceElevated,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  metaChipText: {
    color: Colors.textMuted,
    fontSize: 11,
    fontWeight: '600',
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    paddingTop: 8,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionBtnText: {
    color: Colors.accent,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  noGpsText: {
    color: Colors.textSubtle,
    fontSize: 12,
  },
  deleteBtn: {
    padding: 4,
  },
  emptyBox: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 36,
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
  },
});
