import * as React from "react"

type Ref<T> = React.RefObject<T>
type Props = {
  children: React.ReactNode
  contentRef: Ref<HTMLDivElement | null>
  viewportRef: Ref<HTMLDivElement | null>
  stick: Ref<boolean>
  anchor: Ref<number | null>
  motionKey?: string
}

type PreviousRow = { top: number; bottom: number; opacity?: string }
type Snapshot = { rows: Map<HTMLElement, PreviousRow>; top: number; bottom: number }

export function isChatRow(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && node.dataset.slot === "chat-message"
}

export function reduceChatMotion() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches
}

// Measure before React inserts the new rows so even a short, non-scrolling log can glide.
export class ChatLogContent extends React.Component<Props> {
  private motion = new Map<HTMLElement, Animation>()

  getSnapshotBeforeUpdate(previous: Props): Snapshot | null {
    const { contentRef, viewportRef, motionKey, anchor } = this.props
    const content = contentRef.current
    const viewport = viewportRef.current
    if (previous.motionKey === undefined || motionKey === undefined ||
      previous.motionKey === motionKey || anchor.current !== null || !content || !viewport) return null

    const { top, bottom } = viewport.getBoundingClientRect()
    const rows = new Map(Array.from(content.children).filter(isChatRow).map((row) => {
      const bounds = row.getBoundingClientRect()
      const opacity = this.motion.has(row) ? getComputedStyle(row).opacity : undefined
      return [row, { top: bounds.top, bottom: bounds.bottom, opacity }] as const
    }))
    return { rows, top, bottom }
  }

  componentDidUpdate(_previous: Props, _state: unknown, snapshot: Snapshot | null) {
    const content = this.props.contentRef.current
    const viewport = this.props.viewportRef.current
    if (!snapshot || !content || !viewport) return

    const rows = Array.from(content.children).filter(isChatRow)
    const entering = rows.filter((row) => !snapshot.rows.has(row))
    const visible = (row: HTMLElement) => {
      const previous = snapshot.rows.get(row)
      return previous && previous.bottom > snapshot.top && previous.top < snapshot.bottom
    }
    this.stopMotion()

    if (!this.props.stick.current && !entering.some((row) => row.dataset.from === "user")) {
      // The saved history has a finite window. Keep a visible row in place if the oldest one falls off.
      const reading = rows.find(visible)
      if (reading) viewport.scrollTop += reading.getBoundingClientRect().top - snapshot.rows.get(reading)!.top
      return
    }

    viewport.scrollTop = viewport.scrollHeight
    if (reduceChatMotion()) return

    const moved = rows.filter(visible).map((row) => {
      const previous = snapshot.rows.get(row)!
      return { row, offset: previous.top - row.getBoundingClientRect().top, opacity: previous.opacity }
    })
    const entrance = Math.max(9, moved.at(-1)?.offset ?? 0)
    for (const { row, offset, opacity } of moved) {
      if (Math.abs(offset) >= 0.5 || (opacity !== undefined && Number(opacity) < 1)) this.animate(row, offset, opacity)
    }
    for (const row of entering) this.animate(row, entrance, "0")
  }

  private animate(row: HTMLElement, offset: number, opacity?: string) {
    if (!row.animate) return
    const from: Keyframe = { transform: "translateY(" + offset + "px)" }
    const to: Keyframe = { transform: "translateY(0)" }
    if (opacity !== undefined) {
      from.opacity = opacity
      to.opacity = getComputedStyle(row).opacity
    }
    const animation = row.animate([from, to], { duration: 240, easing: "cubic-bezier(.2, .75, .25, 1)", fill: "backwards" })
    this.motion.set(row, animation)
    animation.onfinish = () => {
      if (this.motion.get(row) === animation) this.motion.delete(row)
    }
  }

  private stopMotion() {
    for (const animation of this.motion.values()) animation.cancel()
    this.motion.clear()
  }

  componentWillUnmount() {
    this.stopMotion()
  }

  render() {
    return (
      <div
        ref={this.props.contentRef}
        data-slot="chat-thread-content"
        className="flex min-h-full flex-col justify-end overflow-clip px-pad-sm pt-4 pb-[calc(var(--chat-thread-inset,0px)+1rem)]"
      >
        {this.props.children}
      </div>
    )
  }
}
