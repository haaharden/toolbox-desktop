import { screen } from 'electron'
import type { Point, Rectangle } from 'electron'

export function fitToWorkArea(bounds: Rectangle | undefined, size: Pick<Rectangle, 'width' | 'height'>,
  placement: 'center' | 'top-right', position: Point | undefined = bounds): Rectangle {
  const matched = bounds && screen.getDisplayMatching(bounds).workArea
  const intersects = bounds && matched && bounds.x < matched.x + matched.width && bounds.y < matched.y + matched.height
    && bounds.x + bounds.width > matched.x && bounds.y + bounds.height > matched.y
  const area = intersects ? matched : screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(size.width, area.width), height = Math.min(size.height, area.height)
  const dx = area.width - width, dy = area.height - height
  if (intersects && position) {
    return { width, height, x: Math.max(area.x, Math.min(position.x, area.x + dx)), y: Math.max(area.y, Math.min(position.y, area.y + dy)) }
  }
  if (placement === 'top-right') return { width, height, x: area.x + Math.max(0, dx - 20), y: area.y + Math.min(20, dy) }
  return { width, height, x: area.x + Math.round(dx / 2), y: area.y + Math.round(dy / 2) }
}
