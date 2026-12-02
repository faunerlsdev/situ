import { StyleSheet, Text, View } from 'react-native';

import { theme } from '@/theme/theme';

/** Video sitting on the map coordinate, with the live badge. A finished transmission uses the report pin instead. */
export function LiveVideoPin() {
  return (
    <View accessibilityRole="image" accessibilityLabel="Transmisión en vivo" style={styles.wrap}>
      <View style={styles.badge}>
        <Text style={styles.badgeText}>EN VIVO</Text>
      </View>
      <View style={styles.screen}>
        <View style={styles.play} />
      </View>
    </View>
  );
}

/** Same size as a report pin. The finished transmission is another point on the map, not a live signal. */
export function ReplayReportPin() {
  return (
    <View accessibilityRole="image" accessibilityLabel="Transmisión" style={styles.report}>
      <View style={styles.reportPlay} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center' },
  badge: { marginBottom: 4, borderRadius: 4, backgroundColor: theme.colors.live, paddingHorizontal: 6, paddingVertical: 2 },
  badgeText: { color: theme.colors.textOnDanger, fontFamily: theme.fontFamily.sansBold, fontSize: 9, letterSpacing: 0.4 },
  screen: {
    width: 70,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 2,
    borderColor: '#FFFFFF',
    backgroundColor: theme.colors.bgGradientCenter,
  },
  play: {
    width: 0,
    height: 0,
    marginLeft: 4,
    borderTopWidth: 8,
    borderBottomWidth: 8,
    borderLeftWidth: 14,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: '#FFFFFF',
  },
  report: {
    width: 32,
    height: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderBottomRightRadius: 16,
    borderBottomLeftRadius: 4,
    backgroundColor: theme.colors.primary,
  },
  reportPlay: {
    width: 0,
    height: 0,
    marginLeft: 2,
    borderTopWidth: 5,
    borderBottomWidth: 5,
    borderLeftWidth: 8,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: theme.colors.textOnPrimary,
  },
});
