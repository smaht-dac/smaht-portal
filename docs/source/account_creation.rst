#########################################
How to Create a SMaHT Data Portal Account
#########################################

.. raw:: html

    <div class="account-creation-nav static-page-top-navigation-container mb-4">
        <a class="nav-link" href="#for-non-network-members-self-registration">
            <i class="icon icon-globe fas"> </i>
            <span class="nav-link-title">Non-Members</span>
            <span class="nav-link-subtitle">Self-Registration</span>

        </a>
        <a class="nav-link" href="#for-smaht-network-members-membership-verification-account-creation">
            <i class="icon icon-users fas"></i>
            <span class="nav-link-title">SMaHT Network Members</span>
            <span class="nav-link-subtitle">Membership Verification & Account Creation</span>
        </a>
    </div>

Follow the account-creation steps according to your SMaHT Network status:

* If you are **not a SMaHT Network member**, follow the self-registration steps below. This creates an account for *open-access data*.
* If you **are a Network member**, you must have your membership verified by the Organization Center (OC), then contact the Data Analysis Center (DAC) to request a Network-member account. *Do not select the non-member self-registration option to request portal access, as you will not obtain the appropriate data access as a Network member*.

The portal's user authentication is managed by Okta, requiring Multi-Factor Authentication (MFA).

All users sign in with a Google Account linked to an institutional or organizational email address. Personal email addresses from free email providers such as Gmail, Yahoo, or Outlook cannot be used to log in.

For protected-access data, self-registered portal users outside of the SMaHT Network can obtain them from dbGaP at this time. To obtain dbGaP access approval, you must use the institutional email address linked to your NIH/eRA or Login.gov account. See the `data access documentation </docs/access/data-availability-and-access>`__ for details.



*******************************************
For Non-Network Members: Self Registration
*******************************************

Overview
========

For non-SMaHT Network members, you can create a data portal account through self-registration. Registering yourself at the SMaHT Data Portal will allow you to log into the portal to explore and download **open-access data** generated from the SMaHT Network.

.. NOTE::
    Due to the nature of our donor consent agreement, raw data and other data or metadata that might identify donors are protected under dbGaP access controls. To learn about open- and protected-access data and how to obtain protected-data access, see the `data access documentation </docs/access/data-availability-and-access>`__.


Instructions
============


Step 1: Click the Login / Register Button to Start
--------------------------------------------------

On the SMaHT Data Portal `homepage </>`__, click the blue **Login / Register** button in the top right corner. This opens the portal sign-in page, a Google-based interface managed by Okta.

|

.. figure:: /static/img/docs/account_creation/login-button.png
   :alt: SMaHT Data Portal Login Button

   SMaHT Data Portal Login Button

|


Step 2: Create or Sign in with a Google Account using Your Institutional Email Address
--------------------------------------------------------------------------------------

|

.. figure:: /static/img/docs/account_creation/login-modal.png
   :alt: SMaHT Data Portal Login Page

   SMaHT Data Portal Login Page

|

.. raw:: html

    <p>On the sign-in page, select <strong>Sign in with Google</strong> and choose a Google Account linked to your institutional or organizational email address (<em>not your GMAIL!</em>). The account must use that existing email address; <span class="underline">you do not need to create a Gmail address</span>. Personal addresses from free email providers such as Gmail, Yahoo, or Outlook cannot be used and will fail login.</p>

If you do not already have a Google Account linked to your institutional or organizational email, create one using Google's existing-email option:

#. Go to the `Google Account Sign In page <https://accounts.google.com/signin>`__. If you already have a Google Account, click *Use another account*.
#. Click *Create account*.
#. Select *For my personal use*.
#. Enter your name.
#. Enter your basic information.
#. Click *Use your existing email*.
#. Enter your institutional or organizational email address.
#. Click *Next*.
#. Verify your email address with the code sent to your existing email.
#. Click *Verify*.


Step 3: Set Up Multi-factor Authentication (MFA)
------------------------------------------------

|

.. figure:: /static/img/docs/account_creation/mfa-setup.png
   :alt: SMaHT Data Portal Login Modal - Set Up Multifactor Authentication

   SMaHT Data Portal Login Modal - Set Up Multifactor Authentication

|

Once you have your Google Account ready with your institutional email, it is time to enroll in multi-factor authentication (MFA) through Okta Verify (*recommended*), Google Authenticator, or email on your mobile phone to sign in to the SMaHT Data Portal. Keep the sign-in page open on a computer while you add your account to the verification app.

.. raw:: html

    <p class="text-with-icon"><strong>Recommended Setup:</strong> <img src="/static/img/misc-icons/okta-verify.png" alt="Okta Verify icon" style="height: 25px"> <strong>Okta Verify</strong></p>

|

.. figure:: /static/img/docs/account_creation/okta-verify-setup.png
   :alt: SMaHT Data Portal Login Interface - Set Up Okta Verify

   SMaHT Data Portal Login Interface - Set Up Okta Verify

|

Keep the SMaHT sign-in page open on a computer. On your mobile phone, install the Okta Verify app from the Apple App Store or Google Play.

#. Download and open Okta Verify, and follow the instructions to add your account.
#. When prompted, scan the QR code shown in the browser on your computer.
#. After connecting SMaHT to your Okta account, return to the browser, complete verification of your account, and click *Continue*.

For other MFA methods such as Google Authenticator, simply follow the instructions on screen. If you need help setting up Okta Verify, see Okta's guides for `iOS <https://help.okta.com/eu/en-us/content/topics/end-user/ov-new-install-qr-ios.htm>`__ or `Android <https://help.okta.com/eu/en-us/Content/Topics/end-user/ov-new-install-qr-android.htm>`__. If no available option works for you, contact the SMaHT Data Analysis Center via the `SMaHT Portal Helpdesk <mailto:smhelp@hms-dbmi.atlassian.net?subject=Okta%20Verify%20help>`__ (click the **Helpdesk** button at the top of the `SMaHT Portal homepage </>`__).


Step 4: Registering yourself as a non-member
--------------------------------------------

|

.. figure:: /static/img/docs/account_creation/self-registration-modal.png
   :alt: SMaHT Data Portal Self-Registration Modal

   SMaHT Data Portal Self-Registration Modal

|

After successful verification of your account with multi-factor authentication, the self-registration form will display your email address. Choose **No, I am not a SMaHT Network member** to continue with non-member self-registration.


Step 5: Complete the Self-Registration Form
-------------------------------------------

|

.. figure:: /static/img/docs/account_creation/self-registration-form.png
   :alt: SMaHT Data Portal Self-Registration Form

   SMaHT Data Portal Self-Registration Form

|

Check that the email shown on the form is your institutional or organizational email address. Enter your first name, last name, and affiliation or institution, then click **Sign Up** to create your SMaHT Data Portal account.

For protected-access data, self-registered portal users outside of the SMaHT Network can obtain them from dbGaP at this time. To obtain dbGaP access approval, you must use the institutional email address linked to your NIH/eRA or Login.gov account. See the `data access documentation </docs/access/data-availability-and-access>`__ for details.

You are done! The next time you log in, simply choose **Sign in with Google** and use the same Google Account and email address. We hope you enjoy using the SMaHT Data Portal!



**********************************************************************
For SMaHT Network Members: Membership Verification & Account Creation
**********************************************************************

.. NOTE::
    SMaHT Network members have **early access** to the data generated by the SMaHT Network. Before creating the SMaHT Data Portal account, a Network member must be verified by the SMaHT Organization Center (OC) at Washington University at St. Louis. **Do not go through the self-registration steps described above**.



Instructions
============


Step 1: Network membership needs to be verified by SMaHT OC
------------------------------------------------------------

SMaHT Network membership is verified by the Organization Center (OC). If you are a new Network member or an associate Network member, please email the OC at `smahtsupport@gowustl.onmicrosoft.com <mailto:smahtsupport@gowustl.onmicrosoft.com>`_ to be verified before contacting DAC about creating the portal account. When contacting OC, the new Network members should cc their PIs and provide their institutional email address. Upon the Network membership verification, the institutional e-mail addresses provided to the OC should be used to log into the SMaHT Data Portal (see **Step 2**).



Step 2: Contact SMaHT DAC to set up your portal account
--------------------------------------------------------

Please email the SMaHT Data Analysis Center (DAC) at `smhelp@hms-dbmi.atlassian.net <mailto:smhelp@hms-dbmi.atlassian.net>`_ (or click *Helpdesk* at the top right corner of the SMaHT Data Portal `homepage </>`__) to have a portal account created as a Network member. *When you contact DAC, provide your full name and institutional email address provided to the OC* (very important!\*).

\*Also, indicate the name of your PI and institution and your membership verification with the OC.

We will notify you once your account is created. In the meantime, please complete Step 3.



Step 3: Create or Sign in with a Google Account using Your Institutional Email Address
--------------------------------------------------------------------------------------

The portal's user authentication is managed by Okta and uses a Google Account for sign-in. Create or use a Google Account linked to the institutional email address in the SMaHT Network Directory. Do not use a personal email address from a free email provider such as Gmail, Yahoo, or Outlook.

.. IMPORTANT::
    Follow these instructions carefully.

.. raw:: html

    <p>You will create and use a Google Account linked to your institutional email, <span class="underline">not a Gmail address</span>. To link your institutional email to a Google Account, follow the steps below:</p>

#. Go to the `Google Account Sign In page <https://accounts.google.com/signin>`__. If you already have a Google Account, click *Use another account*.
#. Click *Create account*.
#. Select *For my personal use*.
#. Enter your name.
#. Enter your basic information.
#. Click *Use your existing email*.
#. Enter your institutional email address listed in the SMaHT Network Directory.
#. Click *Next*.
#. Verify your email address with the code sent to your existing email.
#. Click *Verify*.

|


Step 4: Sign In with Your Google Account linked to your institutional e-mail address
------------------------------------------------------------------------------------

Once the SMaHT Data Analysis Center has created your account (Step 2), choose **Sign in with Google** and use the Google Account linked to your institutional email in the SMaHT Network Directory.

|

.. figure:: /static/img/docs/account_creation/login-modal.png
   :alt: SMaHT Data Portal Login Interface

   SMaHT Data Portal Login Interface

|


Step 5: Set Up Multi-factor Authentication (MFA)
------------------------------------------------

|

.. figure:: /static/img/docs/account_creation/mfa-setup.png
   :alt: SMaHT Data Portal Login Interface - Set Up Multifactor Authentication

   SMaHT Data Portal Login Interface - Set Up Multifactor Authentication

|

Once you have your Google Account ready with your institutional email, it is time to enroll in multi-factor authentication (MFA) through Okta Verify (*recommended*), Google Authenticator, or email on your mobile phone to sign in to the SMaHT Data Portal. Keep the sign-in page open on a computer while you add your account to the verification app.

.. raw:: html

    <p class="text-with-icon"><strong>Recommended Setup:</strong> <img src="/static/img/misc-icons/okta-verify.png" alt="Okta Verify icon" style="height: 25px"> <strong>Okta Verify</strong></p>

|

.. figure:: /static/img/docs/account_creation/okta-verify-setup.png
   :alt: SMaHT Data Portal Login Interface - Set Up Okta Verify

   SMaHT Data Portal Login Interface - Set Up Okta Verify

|

Keep the SMaHT sign-in page open on a computer. On your mobile phone, install the Okta Verify app from the Apple App Store or Google Play.

#. Download and open Okta Verify and follow the instructions to add your account.
#. When prompted, scan the QR code shown in the browser on your computer.
#. After connecting SMaHT to your Okta account, return to the browser, complete verification of your account, and click *Continue*.

For other MFA methods such as Google Authenticator, simply follow the instructions on screen. If you need help setting up Okta Verify, see Okta's guides for `iOS <https://help.okta.com/eu/en-us/content/topics/end-user/ov-new-install-qr-ios.htm>`__ or `Android <https://help.okta.com/eu/en-us/Content/Topics/end-user/ov-new-install-qr-android.htm>`__. If no available option works for you, contact the SMaHT Data Analysis Center via the `SMaHT Portal Helpdesk <mailto:smhelp@hms-dbmi.atlassian.net?subject=Okta%20Verify%20help>`__ (click the **Helpdesk** button at the top of the `SMaHT Portal homepage </>`__).



***********************
FAQ and Troubleshooting
***********************

**I already have a Google account set up with my institutional email address used for other data portals (e.g., 4DN). Can I sign into the SMaHT Portal using that Google account?**

Yes, as long as the Google Account is linked to the same institutional email address you provided to SMaHT OC and DAC. Use **Sign in with Google** and follow any Okta verification prompts.

|

**I tried to create a Google account, but it said “That username is taken. Try another.” What should I do?**

Looks like your institutional email is already used as the primary email on a different Google Account. You should be able to recover the account by going to the Google Accounts password change page. There, enter your institutional email, and Google will send a recovery email to the email address on file.

|

**I tried to log in with my Google account, but the portal says: “Account Unauthorized: An account associated with the email address does not exist in the system.” What should I do?**

This means that SMaHT DAC hasn't finished setting up your account. If you have not requested access yet, please return to Step 2 above. You can also click the “Help Desk” button on the top right corner of the SMaHT data portal homepage (`https://data.smaht.org </>`__) or the “Request Access” button in the “Account Unauthorized” popup to start an email request to DAC in your computer's default email client.

|

**I tried to log in with my Google account, but the portal says: “Something went wrong.” What should I do?**

This sounds like a technical error on our end. Please submit a bug report to `smhelp@hms-dbmi.atlassian.net <mailto:smhelp@hms-dbmi.atlassian.net>`_ and include information about the operating system and web browser you are using. Also include the email address that you used to sign in.
