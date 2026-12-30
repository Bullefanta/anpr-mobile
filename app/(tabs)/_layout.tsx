import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';
import { useAnpr } from '@/src/context/AnprContext';
import { Colors } from '@/src/theme/colors';

export default function TabLayout() {
  const { watchlist } = useAnpr();

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: Colors.surface },
        headerTintColor: Colors.text,
        headerTitleStyle: { fontWeight: '700' },
        headerShadowVisible: false,
        tabBarStyle: {
          backgroundColor: Colors.surface,
          borderTopColor: Colors.border,
          borderTopWidth: 1,
        },
        tabBarActiveTintColor: Colors.accent,
        tabBarInactiveTintColor: Colors.textSubtle,
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '600',
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Skanna',
          headerShown: false,
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="scan-outline"
              size={size}
              color={typeof color === 'string' ? color : Colors.textSubtle}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="history"
        options={{
          title: 'Historik',
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="time-outline"
              size={size}
              color={typeof color === 'string' ? color : Colors.textSubtle}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="watchlist"
        options={{
          title: 'Bevakning',
          tabBarBadge: watchlist.length > 0 ? watchlist.length : undefined,
          tabBarBadgeStyle: {
            backgroundColor: Colors.red,
            color: '#FFFFFF',
            fontSize: 10,
            fontWeight: '700',
          },
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="shield-outline"
              size={size}
              color={typeof color === 'string' ? color : Colors.textSubtle}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Inställningar',
          tabBarIcon: ({ color, size }) => (
            <Ionicons
              name="options-outline"
              size={size}
              color={typeof color === 'string' ? color : Colors.textSubtle}
            />
          ),
        }}
      />
    </Tabs>
  );
}
