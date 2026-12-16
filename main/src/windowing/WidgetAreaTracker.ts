import { Rectangle, Point, screen } from "electron";
import { uIOhook, UiohookKey, UiohookMouseEvent } from "uiohook-napi";
import type { OverlayWindow } from "./OverlayWindow";
import type { ServerEvents } from "../server";

export class WidgetAreaTracker {
  private holdKey!: string;
  private from!: Point;
  private area!: Rectangle;
  private closeThreshold!: number;
  // Only used on macOS, see `isHoldKeyPressed`
  private ctrlReleases = 0;

  constructor(
    private server: ServerEvents,
    private overlay: OverlayWindow,
  ) {
    this.server.onEventAnyClient("OVERLAY->MAIN::track-area", (opts) => {
      this.holdKey = opts.holdKey;

      if (process.platform === "win32") {
        this.closeThreshold = opts.closeThreshold * opts.dpr;
        this.from = screen.dipToScreenPoint(opts.from);
        // NOTE: bug in electron accepting only integers
        this.area = screen.dipToScreenRect(null, roundRect(opts.area));
      } else if (process.platform === "linux") {
        this.closeThreshold = opts.closeThreshold * opts.dpr;

        const display = screen.getDisplayNearestPoint(opts.from);
        const scaleX = (value: number) =>
          scaleNumberByDisplay(
            value,
            display.bounds.x,
            display.nativeOrigin.x,
            display.scaleFactor,
          );
        const scaleY = (value: number) =>
          scaleNumberByDisplay(
            value,
            display.bounds.y,
            display.nativeOrigin.y,
            display.scaleFactor,
          );

        // scale coordinates using the display scale factor.
        this.from = {
          x: scaleX(opts.from.x),
          y: scaleY(opts.from.y),
        };

        this.area = roundRect({
          x: scaleX(opts.area.x),
          y: scaleY(opts.area.y),
          width: opts.area.width * display.scaleFactor,
          height: opts.area.height * display.scaleFactor,
        });
      } else {
        this.closeThreshold = opts.closeThreshold;
        this.from = opts.from;
        this.area = opts.area;
      }

      this.removeListeners();
      uIOhook.addListener("mousemove", this.handleMouseMove);
      uIOhook.addListener("mousedown", this.handleMouseDown);
    });

    if (process.platform === "darwin") {
      uIOhook.on("keyup", (e) => {
        if (
          e.keycode === UiohookKey.Ctrl ||
          e.keycode === UiohookKey.CtrlRight
        ) {
          this.ctrlReleases += 1;
        }
      });
    }
  }

  /** Must be called right before simulating the keys that copy an item. */
  beforeCopyItem() {
    this.ctrlReleases = 0;
  }

  removeListeners() {
    uIOhook.removeListener("mousemove", this.handleMouseMove);
    uIOhook.removeListener("mousedown", this.handleMouseDown);
  }

  private isHoldKeyPressed(e: UiohookMouseEvent) {
    if (process.platform === "darwin" && this.holdKey === "Ctrl") {
      // Copying an item on macOS simulates a release of Ctrl, after which
      // `e.ctrlKey` is false even if the user is still holding the key. The
      // first release is the simulated one, the second is the user's.
      return this.ctrlReleases < 2;
    }
    const modifier = e.ctrlKey ? "Ctrl" : e.altKey ? "Alt" : undefined;
    return modifier === this.holdKey;
  }

  private readonly handleMouseMove = (e: UiohookMouseEvent) => {
    if (!this.overlay.isInteractable && !this.isHoldKeyPressed(e)) {
      const distance = Math.hypot(e.x - this.from.x, e.y - this.from.y);
      if (distance > this.closeThreshold) {
        this.server.sendEventTo("broadcast", {
          name: "MAIN->OVERLAY::hide-exclusive-widget",
          payload: undefined,
        });
        this.removeListeners();
      }
    } else if (isPointInsideRect(e, this.area)) {
      this.overlay.assertOverlayActive();
    } else if (this.overlay.isInteractable) {
      this.removeListeners();
      this.overlay.assertGameActive();
    }
  };

  private readonly handleMouseDown = (e: UiohookMouseEvent) => {
    if (isPointInsideRect(e, this.area)) {
      this.removeListeners();
      this.overlay.assertOverlayActive();
    }
  };
}

function isPointInsideRect(point: Point, rect: Rectangle) {
  return (
    point.x > rect.x &&
    point.x < rect.x + rect.width &&
    point.y > rect.y &&
    point.y < rect.y + rect.height
  );
}

function roundRect(rect: Rectangle) {
  // NOTE: bug in electron accepting only integers
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}
function scaleNumberByDisplay(
  value: number,
  boundValue: number,
  nativeValue: number,
  scaleFactor: number,
) {
  return (value - boundValue + nativeValue) * scaleFactor;
}
