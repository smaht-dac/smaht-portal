from pyramid.httpexceptions import HTTPUnauthorized
from snovault.authentication import get_jwt_from_auth_header
from snovault.project.authentication import SnovaultProjectAuthentication

from ..authentication import SMAHTAuth0AuthenticationPolicy, email_is_not_restricted


class SMAHTProjectAuthentication(SnovaultProjectAuthentication):
    def login(self, context, request, *, samesite):
        """ Refuses a restricted email address before snovault saves the token as the session cookie.

            The authentication policy rejects every request that carries a restricted user's token,
            so a saved cookie would fail each page load until the token expired. A token that does
            not verify is still saved, as before, and later requests treat it as expired.
        """
        # Read the token the same way snovault's login does
        token = get_jwt_from_auth_header(request)
        if token is None:
            token = request.json_body.get('id_token')
        jwt_info = SMAHTAuth0AuthenticationPolicy.get_token_info(token, request) if token else None
        if jwt_info:
            email_is_not_restricted(request.registry, jwt_info)
        return super().login(context, request, samesite=samesite)

    def namespaced_authentication_policy_authenticated_userid(self, namespaced_authentication_policy, request,
                                                              set_user_info_property):
        set_user_info_property = True
        return super().namespaced_authentication_policy_authenticated_userid(namespaced_authentication_policy, request,
                                                                             set_user_info_property)

    def note_auth0_authentication_policy_unauthenticated_userid(self, auth0_authentication_policy, request, email,
                                                                id_token):
        # Allow access basic user credentials from request obj after authenticating & saving request
        def get_user_info(request):
            user_props = request.embed('/session-properties',
                                       as_user=email)  # Performs an authentication against DB for user.
            if not user_props.get('details'):
                raise HTTPUnauthorized(
                    title="Could not find user info for {}".format(email),
                    headers={'WWW-Authenticate': "Bearer realm=\"{}\"; Basic realm=\"{}\"".format(request.domain,
                                                                                                  request.domain)}
                )
            user_props['id_token'] = id_token
            return user_props

        request.set_property(get_user_info, "user_info", True)
