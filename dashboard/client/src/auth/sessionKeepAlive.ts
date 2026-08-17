import defaultKeycloak from "./keycloak";

/**
 * Keycloak ends a session after `ssoSessionIdleTimeout` with no token refresh.
 * Screens like Create Simulation are edited entirely client-side, so nothing
 * hits the server and the session silently lapses while the user is working —
 * the next save then bounces them to the login page and loses the work.
 *
 * This keeps the session alive for as long as the user is genuinely active, and
 * warns before an idle session is allowed to lapse. It never navigates away on
 * its own, so unsaved work is always left on screen.
 */

const ACTIVITY_EVENTS = ["mousedown", "keydown", "wheel", "touchstart"] as const;

/** Fired before the "session ended" notice so open screens can flush a local backup. */
export const SESSION_ENDING_EVENT = "vcpps:session-ending";

/** Client windows are deliberately shorter than the realm idle timeout so the warning always lands first. */
const DEFAULTS = {
    idleLimitMs: 30 * 60 * 1000,
    warningLeadMs: 5 * 60 * 1000,
    refreshIntervalMs: 4 * 60 * 1000,
    tickMs: 1000,
    /** Transient network blips must not be mistaken for an ended session. */
    maxRefreshFailures: 3,
};

export type SessionEndReason = "inactivity" | "refresh-failed";

export interface SessionKeepAliveHandlers {
    /** Idle countdown has entered the warning window. */
    onWarn?: (secondsLeft: number) => void;
    onTick?: (secondsLeft: number) => void;
    onDismiss?: () => void;
    /** Session is gone. The caller decides what to show — this module never redirects. */
    onEnd?: (reason: SessionEndReason) => void;
}

export type SessionKeepAliveConfig = Partial<typeof DEFAULTS>;

export interface SessionKeepAliveController {
    stop: () => void;
    extend: () => Promise<boolean>;
    markActivity: () => void;
}

/** Only the piece of Keycloak this module needs, so the behaviour can be exercised in isolation. */
export interface TokenRefresher {
    updateToken: (minValidity: number) => Promise<boolean>;
}

export function startSessionKeepAlive(
    handlers: SessionKeepAliveHandlers = {},
    config: SessionKeepAliveConfig = {},
    client: TokenRefresher = defaultKeycloak as unknown as TokenRefresher,
): SessionKeepAliveController {
    const cfg = { ...DEFAULTS, ...config };

    let lastActivityAt = Date.now();
    let lastRefreshAt = Date.now();
    let refreshFailures = 0;
    let warningShown = false;
    let refreshing = false;
    let ended = false;
    let stopped = false;
    let tickTimer: ReturnType<typeof setInterval> | null = null;

    const markActivity = () => {
        // While the warning is up the user must acknowledge it explicitly,
        // otherwise a stray click behind the overlay would hide the notice.
        if (stopped || ended || warningShown) return;
        lastActivityAt = Date.now();
    };

    const end = (reason: SessionEndReason) => {
        if (ended) return;
        ended = true;
        detach();
        handlers.onEnd?.(reason);
    };

    const refresh = async (): Promise<boolean> => {
        if (refreshing) return false;
        refreshing = true;
        try {
            // Forced (-1) on purpose. updateToken() with a validity window is a no-op while the
            // token is still fresh, and a no-op never reaches Keycloak — which is precisely what
            // leaves the server-side idle timer running down. Only a real refresh resets it.
            await client.updateToken(-1);
            lastRefreshAt = Date.now();
            refreshFailures = 0;
            return true;
        } catch (err) {
            refreshFailures += 1;
            console.warn(`[session] token refresh failed (${refreshFailures}/${cfg.maxRefreshFailures})`, err);
            if (refreshFailures >= cfg.maxRefreshFailures) end("refresh-failed");
            return false;
        } finally {
            refreshing = false;
        }
    };

    const tick = () => {
        if (stopped || ended) return;

        const msLeft = cfg.idleLimitMs - (Date.now() - lastActivityAt);

        if (msLeft <= 0) {
            end("inactivity");
            return;
        }

        if (msLeft <= cfg.warningLeadMs) {
            const secondsLeft = Math.ceil(msLeft / 1000);
            if (!warningShown) {
                warningShown = true;
                handlers.onWarn?.(secondsLeft);
            }
            handlers.onTick?.(secondsLeft);
            // Deliberately stop refreshing here: an unattended session should lapse.
            return;
        }

        if (Date.now() - lastRefreshAt >= cfg.refreshIntervalMs) void refresh();
    };

    const onVisibilityChange = () => {
        if (document.visibilityState !== "visible" || stopped || ended || warningShown) return;
        // A backgrounded tab throttles timers, so the token may be stale on return.
        void refresh();
    };

    const attach = () => {
        ACTIVITY_EVENTS.forEach((evt) =>
            window.addEventListener(evt, markActivity, { passive: true, capture: true }),
        );
        document.addEventListener("visibilitychange", onVisibilityChange);
        tickTimer = setInterval(tick, cfg.tickMs);
    };

    const detach = () => {
        ACTIVITY_EVENTS.forEach((evt) =>
            window.removeEventListener(evt, markActivity, { capture: true } as EventListenerOptions),
        );
        document.removeEventListener("visibilitychange", onVisibilityChange);
        if (tickTimer) {
            clearInterval(tickTimer);
            tickTimer = null;
        }
    };

    const extend = async (): Promise<boolean> => {
        if (ended) return false;
        const ok = await refresh();
        if (!ok) return false;
        lastActivityAt = Date.now();
        if (warningShown) {
            warningShown = false;
            handlers.onDismiss?.();
        }
        return true;
    };

    const stop = () => {
        stopped = true;
        detach();
    };

    attach();

    return { stop, extend, markActivity };
}
