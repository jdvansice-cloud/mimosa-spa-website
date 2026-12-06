/**
 * Where a gift card comes from, as staff read it: the branch whose serial
 * series minted it, `Online` when it is the shop's series, or `Sin sede` when
 * the card has no series (or one that is no longer listed).
 *
 * `configs` are rows of gift_card_serial_config; `shopSeriesId` is
 * gc_shop_settings.serial_config_id.
 */
export function originLabel(
  configId: string | null,
  configs: { id: string; location_name: string }[],
  shopSeriesId: string | null,
): string {
  if (!configId) return 'Sin sede'
  if (shopSeriesId && configId === shopSeriesId) return 'Online'
  return configs.find(c => c.id === configId)?.location_name ?? 'Sin sede'
}
