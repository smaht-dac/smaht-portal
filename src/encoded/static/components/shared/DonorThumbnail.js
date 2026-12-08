import React, { useState } from 'react';

/**
 * Donor figure with the donor ID above and age and sex below, as on the
 * Consortium Hub. Styles come from the `donor-thumbnail` mixin in
 * scss/encoded/modules/_utils.scss.
 * @param {string} donorId - The donor ID
 * @param {number|string} age - The donor age
 * @param {string} sex - The donor sex initial, 'F' or 'M'
 * @param {string} donorHref - Link to the donor; without one the thumbnail is not a link
 * @param {string} className - Extra classes for the container
 * @returns {JSX.Element} The rendered DonorThumbnail component
 */
export const DonorThumbnail = ({
    donorId = null,
    age = null,
    sex = 'M',
    donorHref = '',
    className = '',
}) => {
    const [imgLoaded, setImgLoaded] = useState(false);
    const thumbnailSrc =
        sex === 'F'
            ? '/static/img/anatomy-icons/donor-thumbnail-f.png'
            : '/static/img/anatomy-icons/donor-thumbnail-m.png';
    const sexLabel = sex === 'F' ? 'Female' : 'Male';
    const label = `Donor ${donorId}, age ${age}, ${sexLabel}`;
    const containerClassName = `donor-thumbnail-container ${
        sex === 'F' ? 'female' : 'male'
    }${className ? ' ' + className : ''}`;

    const contents = (
        <>
            <div className="donor-id fw-medium" aria-hidden="true">
                {donorId}
            </div>
            <div className="donor-thumbnail-image">
                <img
                    src={thumbnailSrc}
                    alt=""
                    className={imgLoaded ? 'loaded' : ''}
                    onLoad={() => setImgLoaded(true)}
                />
                <div className="details" aria-hidden="true">
                    <span className="age fw-medium">{age}</span>
                    <span className="sex fw-medium">{sex}</span>
                </div>
            </div>
        </>
    );

    if (!donorHref) {
        // Not a link, e.g. inside another control such as a toggle button
        return (
            <div className={containerClassName} role="img" aria-label={label}>
                {contents}
            </div>
        );
    }

    return (
        <a className={containerClassName} href={donorHref} aria-label={label}>
            {contents}
        </a>
    );
};
