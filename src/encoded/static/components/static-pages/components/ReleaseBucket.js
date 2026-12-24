import React from 'react';

// The checkbox is optional for timelines that only allow one selected period.
export const ReleaseBucket = ({ label, count, isSelected, isChecking, onSelect, onToggle, disabled = false, ariaLabel }) => (
    <div className={`release-bucket-row ${isSelected ? 'selected' : ''} ${disabled ? 'disabled' : ''}`}>
        {onToggle ? (
            <label className="release-bucket-check">
                <input type="checkbox" aria-label={`Include ${label}`} checked={isChecking && isSelected} onChange={onToggle} />
            </label>
        ) : null}
        <button type="button"
            className={`release-bucket-btn ${isSelected ? 'selected' : ''} ${onToggle ? '' : 'single-select'}`}
            aria-label={ariaLabel} aria-pressed={isSelected} disabled={disabled} onClick={onSelect}>
            <span className="bucket-label">{label}</span>
            <span className="bucket-count">{count}</span>
        </button>
    </div>
);
