import React from 'react';

export const TimelineDetailsHeader = ({ title, subtitle, live = false }) => (
    <>
        <div className="recent-releases-matrix-header" aria-live={live ? 'polite' : undefined}>
            <div>
                <h3 className="recent-releases-title mb-0">{title}</h3>
                {subtitle ? <p className="recent-releases-subtitle mb-0">{subtitle}</p> : null}
            </div>
        </div>
        <div className="recent-releases-divider" />
    </>
);
