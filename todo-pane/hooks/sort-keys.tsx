import type { ClientModule } from 'claude-code'

/**
 * The desktop's keys while reordering: the pane's own elements hear none, a region like this does once
 * clicked (until Escape or a click elsewhere). Each ↑ or ↓ goes to the hooks module, Shift with it:
 * alone it selects, with Shift it moves.
 */
const SortKeys: ClientModule = (props, surface) => {
  const { Box, Text } = surface.elements
  const what = (props as { what?: string } | null)?.what === 'group' ? 'group' : 'task'
  surface.onKey(event => {
    if (event.key === 'up' || event.key === 'down') surface.post({ key: event.key, shift: event.shift === true })
  })
  return (
    <Box borderStyle="round" borderColor="subtle" paddingX={1}>
      <Text size="caption" dimColor wrap="truncate-end">
        {`Click here for keys: ↑↓ select a ${what} · Shift+↑↓ move it`}
      </Text>
    </Box>
  )
}
export default SortKeys
