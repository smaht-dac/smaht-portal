import React, { useState, useRef, useCallback, useEffect, useId } from 'react';
import PropTypes from 'prop-types';
import { OverlayTrigger } from 'react-bootstrap';

// Delay before hiding, so the cursor can cross the gap between the trigger and the popover
const DEFAULT_HIDE_DELAY_MS = 150;

const isTouch = (evt) => evt.pointerType === 'touch';

/**
 * Wraps `children` in an OverlayTrigger whose popover can hold interactive
 * content such as links. Follows WCAG 1.4.13 (Content on Hover or Focus):
 * - Mouse: opens on hover and stays open while the pointer is over the
 *   trigger or the popover.
 * - Keyboard: opens on focus, closes on blur.
 * - Touch: tap toggles it, tapping anywhere else closes it.
 * - Escape always closes it.
 *
 * Children are wrapped in a focusable span, so this also works for disabled
 * buttons, which don't reliably fire mouse or focus events.
 */
export const HoverablePopoverTrigger = ({
    overlay,
    children,
    placement = 'top',
    hideDelayMs = DEFAULT_HIDE_DELAY_MS,
    className = 'd-inline-flex',
}) => {
    const [show, setShow] = useState(false);
    const hideTimeoutRef = useRef(null);
    const triggerRef = useRef(null);
    const generatedId = useId();
    const popoverId = overlay?.props?.id ?? `hoverable-popover-${generatedId}`;

    const clearHideTimeout = useCallback(() => {
        if (hideTimeoutRef.current) {
            clearTimeout(hideTimeoutRef.current);
            hideTimeoutRef.current = null;
        }
    }, []);

    const open = useCallback(() => {
        clearHideTimeout();
        setShow(true);
    }, [clearHideTimeout]);

    const close = useCallback(() => {
        clearHideTimeout();
        setShow(false);
    }, [clearHideTimeout]);

    const scheduleClose = useCallback(() => {
        clearHideTimeout();
        hideTimeoutRef.current = setTimeout(() => setShow(false), hideDelayMs);
    }, [clearHideTimeout, hideDelayMs]);

    // Touch devices also fire pointerenter on tap, so hover handling is mouse/pen only
    const onPointerEnter = useCallback(
        (evt) => {
            if (!isTouch(evt)) open();
        },
        [open]
    );
    const onPointerLeave = useCallback(
        (evt) => {
            if (!isTouch(evt)) scheduleClose();
        },
        [scheduleClose]
    );
    const onTriggerPointerUp = useCallback((evt) => {
        if (isTouch(evt)) setShow((prev) => !prev);
    }, []);

    // While open, close on Escape and on taps/clicks outside the trigger and popover
    useEffect(() => {
        if (!show) return undefined;
        const onKeyDown = (evt) => {
            if (evt.key === 'Escape') close();
        };
        const onDocumentPointerDown = (evt) => {
            const popoverElem = document.getElementById(popoverId);
            if (
                triggerRef.current?.contains(evt.target) ||
                popoverElem?.contains(evt.target)
            ) {
                return;
            }
            close();
        };
        document.addEventListener('keydown', onKeyDown);
        document.addEventListener('pointerdown', onDocumentPointerDown);
        return () => {
            document.removeEventListener('keydown', onKeyDown);
            document.removeEventListener('pointerdown', onDocumentPointerDown);
        };
    }, [show, close, popoverId]);

    useEffect(() => clearHideTimeout, [clearHideTimeout]);

    const overlayHandlers = {
        id: popoverId,
        onPointerEnter,
        onPointerLeave,
        onFocus: open,
        onBlur: scheduleClose,
    };
    const overlayWithHandlers = overlay
        ? React.cloneElement(overlay, overlayHandlers)
        : null;

    return (
        <OverlayTrigger
            trigger={[]}
            show={show && !!overlay}
            placement={placement}
            overlay={overlayWithHandlers || <></>}>
            <span
                ref={triggerRef}
                className={className}
                tabIndex={0}
                aria-expanded={show}
                aria-describedby={show ? popoverId : undefined}
                onPointerEnter={onPointerEnter}
                onPointerLeave={onPointerLeave}
                onPointerUp={onTriggerPointerUp}
                onFocus={open}
                onBlur={scheduleClose}>
                {children}
            </span>
        </OverlayTrigger>
    );
};

HoverablePopoverTrigger.propTypes = {
    overlay: PropTypes.element,
    children: PropTypes.node.isRequired,
    placement: PropTypes.string,
    hideDelayMs: PropTypes.number,
    className: PropTypes.string,
};
