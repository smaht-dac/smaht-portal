import React from 'react';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function calendarCells(month, days) {
    const first = new Date(`${month}-01T00:00:00Z`);
    if (Number.isNaN(first.getTime())) return [];
    const year = first.getUTCFullYear();
    const monthIndex = first.getUTCMonth();
    const length = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
    const byDate = new Map(days.map((day) => [day.key, day]));
    const cells = Array.from({ length: first.getUTCDay() }, (_, index) => {
        return { key: `start-${index}` };
    });
    for (let day = 1; day <= length; day++) {
        const key = `${month}-${String(day).padStart(2, '0')}`;
        const date = new Date(`${key}T00:00:00Z`);
        cells.push({ key, day, data: byDate.get(key), label: date.toLocaleDateString('en-US', {
            month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC',
        }) });
    }
    while (cells.length % 7) cells.push({ key: `end-${cells.length}` });
    return cells;
}

export const ReleaseCalendar = ({ month, days = [], selectedDates = [], onSelect,
    formatCount = String, singular = 'file', plural = 'files' }) => (
        <>
            <div className="release-weekdays-grid">
                {WEEKDAYS.map((label) => <span key={label} className="release-weekday-label">{label}</span>)}
            </div>
            <div className="release-calendar-grid">
                {calendarCells(month, days).map((cell) => {
                    if (!cell.day) return <span key={cell.key} className="release-day-pad" aria-hidden="true" />;
                    const count = cell.data?.count || 0;
                    const selected = selectedDates.includes(cell.key);
                    return (
                        <button key={cell.key} type="button"
                            className={`release-day-btn ${cell.data ? 'has-data' : 'no-data'} ${selected ? 'selected' : ''}`}
                            onClick={cell.data ? () => onSelect(cell.data) : undefined}
                            disabled={!cell.data} aria-pressed={selected} title={cell.label}
                            aria-label={`${cell.label}, ${count} ${count === 1 ? singular : plural}`}>
                            <span className="day-num">{cell.day}</span>
                            {cell.data ? <span className="day-count">{formatCount(count)}</span> : null}
                        </button>
                    );
                })}
            </div>
        </>
);
