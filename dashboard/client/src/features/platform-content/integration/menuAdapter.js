/**
 * Converts CMS navigation to a neutral menu contribution shape.
 * Adapt the returned keys to your existing sidebar model instead of coupling the
 * content feature to the current application's navigation implementation.
 */
export function buildMenuContribution(navigation) {
  return [...navigation]
    .filter((item) => item.enabled)
    .sort((a, b) => a.order - b.order)
    .map((item) => {
      if (item.type === 'group') {
        return {
          key: item.id,
          label: item.label,
          iconKey: item.iconKey,
          collapsible: true,
          defaultExpanded: item.defaultExpanded,
          children: [...item.children]
            .filter((child) => child.enabled)
            .sort((a, b) => a.order - b.order)
            .map((child) => ({
              key: child.id,
              label: child.label,
              iconKey: child.iconKey,
              to: child.route
            }))
        };
      }

      return {
        key: item.id,
        label: item.label,
        iconKey: item.iconKey,
        to: item.route
      };
    });
}

/**
 * Optional helper when your existing menu is a simple array and you want the new
 * group + Smart Manufacturing item inserted after a known existing item.
 */
export function insertMenuContribution(existingItems, contribution, { afterKey } = {}) {
  if (!afterKey) return [...existingItems, ...contribution];
  const index = existingItems.findIndex((item) => item.key === afterKey);
  if (index < 0) return [...existingItems, ...contribution];
  return [
    ...existingItems.slice(0, index + 1),
    ...contribution,
    ...existingItems.slice(index + 1)
  ];
}
