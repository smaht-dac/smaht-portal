import React from 'react';
import { JWT } from '@hms-dbmi-bgm/shared-portal-components/es/components/util';

/** Keep visitor-specific links out of stored/shared announcement content. */
export const CurrentUserProfileLink = ({ session, children = 'Profile page' }) => {
    const userId = session ? JWT.getUserInfo()?.details?.uuid : null;
    return userId ? <a href={`/users/${userId}/`}>{children}</a> : <>{children}</>;
};
