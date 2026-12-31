import { NextResponse } from 'next/server'
import { requireAdmin, getAdminServiceClient, listAllAuthUsers } from '@/lib/admin'
import { getPostHogServerClient, serverDefaultProperties } from '@/lib/posthog'
import { sendCampaignEmail, getUnsubscribeUrl, BASE_URL } from '@/lib/email'
import { LEGACY_USERS_AUDIENCE, legacyRecipients, readLegacyUsers } from '@/lib/legacy-users'
import { OPT_OUT_LIST_MISSING, isMissingTable, isOptedOut, readEmailOptOuts } from '@/lib/email-opt-outs'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let admin
  try {
    admin = await requireAdmin()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const { id } = await params
  const body = await request.json().catch(() => ({}))
  const { user_ids, step_id } = body as { user_ids?: string[]; step_id?: string }

  const supabase = await getAdminServiceClient()

  // Fetch campaign
  const { data: campaign, error: campaignError } = await supabase
    .from('campaigns')
    .select('*')
    .eq('id', id)
    .single()

  if (campaignError || !campaign) {
    return NextResponse.json({ error: 'Campaign not found' }, { status: 404 })
  }

  if (!campaign.is_active) {
    return NextResponse.json({ error: 'Campaign is inactive' }, { status: 400 })
  }

  // Get step content if step_id provided
  let step: Record<string, unknown> | null = null
  if (step_id) {
    const { data: stepData, error: stepError } = await supabase
      .from('campaign_steps')
      .select('*')
      .eq('id', step_id)
      .eq('campaign_id', id)
      .single()

    if (stepError || !stepData) {
      return NextResponse.json({ error: 'Step not found' }, { status: 404 })
    }
    step = stepData
  }

  // Determine delivery channel
  const deliveryChannel = (step?.delivery_channel as string) ?? campaign.delivery_channel ?? 'in_app'

  // Validate the email template up front: failing after the in-app loop
  // would leave every user with an in-app message and a retry would double it.
  const sendsEmail = deliveryChannel === 'email' || deliveryChannel === 'both'
  const templateSlug = (step?.template_slug as string | null) ?? null
  if (sendsEmail && !templateSlug) {
    return NextResponse.json(
      { error: 'Step has no email template configured' },
      { status: 400 },
    )
  }

  // Former Dial8 users have no account here: email only, never once unsubscribed.
  if (campaign.audience_source === LEGACY_USERS_AUDIENCE) {
    if (!sendsEmail || !templateSlug) {
      return NextResponse.json(
        { error: 'Former Dial8 users have no account here, so they get email only: pick a step that sends an email' },
        { status: 400 },
      )
    }
    const { data: rows, error: readError } = await readLegacyUsers(supabase)
    if (readError) {
      return NextResponse.json(
        { error: isMissingTable(readError) ? 'No former Dial8 users are loaded yet' : readError.message },
        { status: isMissingTable(readError) ? 400 : 500 },
      )
    }
    // The opt-out list (739) as well as the row's own flag: an address that
    // unsubscribed from another campaign's email before this row was loaded.
    // Without 739 the flag alone decides.
    const optOuts = await readEmailOptOuts(supabase)
    if (optOuts.error && !isMissingTable(optOuts.error)) {
      return NextResponse.json({ error: optOuts.error.message }, { status: 500 })
    }
    const flagged = rows.map((r) => (isOptedOut(optOuts.data, r.email) ? { ...r, unsubscribed: true } : r))
    const { send, unsubscribed, unknown } = legacyRecipients(flagged, user_ids)
    if (send.length === 0) {
      return NextResponse.json({ error: 'No former Dial8 users to send to (unsubscribed ones are left out)' }, { status: 400 })
    }

    let sent = 0
    let failed = 0
    for (const person of send) {
      try {
        await sendCampaignEmail({
          to: person.email,
          step: templateSlug,
          campaignId: campaign.id,
          supabase,
          templateVars: {
            unsubscribe_url: getUnsubscribeUrl(person.email),
            download_url: `${BASE_URL}/api/download`,
          },
        })
        sent++
      } catch {
        failed++
      }
    }

    getPostHogServerClient()?.capture({
      distinctId: admin.id,
      event: 'admin_campaign_sent',
      properties: {
        ...serverDefaultProperties,
        campaign_id: id,
        campaign_title: campaign.title,
        audience_source: LEGACY_USERS_AUDIENCE,
        step_id: step_id ?? null,
        delivery_channel: deliveryChannel,
        target_count: send.length,
        email_success: sent,
        email_failed: failed,
        skipped_unsubscribed: unsubscribed,
      },
    })

    return NextResponse.json({
      success: sent,
      failed,
      total: send.length,
      // The audience table's result dialog reads a count and its reason.
      skipped: unsubscribed + unknown,
      skippedReason: unknown > 0 ? 'unsubscribed or no longer on the list' : 'unsubscribed',
      skippedDetail: { unsubscribed, unknown },
      details: {
        in_app: { success: 0, failed: 0 },
        email: { success: sent, failed },
      },
    })
  }

  // Account holders (the auth_users audience). One read of the accounts and,
  // for an email, of the opt-out list, before anything is sent: a failure
  // after the in-app loop would leave messages a retry doubles.
  const needsAccounts = !(user_ids && user_ids.length > 0) || sendsEmail
  let accounts: Awaited<ReturnType<typeof listAllAuthUsers>> = []
  if (needsAccounts) {
    try {
      accounts = await listAllAuthUsers(supabase)
    } catch (error) {
      return NextResponse.json({ error: (error as Error).message }, { status: 500 })
    }
  }

  const targetUserIds =
    user_ids && user_ids.length > 0 ? user_ids : accounts.filter((u) => u.last_sign_in_at).map((u) => u.id)

  if (targetUserIds.length === 0) {
    return NextResponse.json({ error: 'No target users found' }, { status: 400 })
  }

  // Who gets the email: never an address that unsubscribed (migration 739).
  // Account holders have no unsubscribed flag of their own, so without the
  // list nobody is emailed.
  const emailTargets: (string | null)[] = []
  let optedOutCount = 0
  if (sendsEmail) {
    const optOuts = await readEmailOptOuts(supabase)
    if (optOuts.error) {
      return isMissingTable(optOuts.error)
        ? NextResponse.json({ error: OPT_OUT_LIST_MISSING }, { status: 503 })
        : NextResponse.json({ error: optOuts.error.message }, { status: 500 })
    }
    const emailById = new Map(accounts.map((u) => [u.id, u.email ?? null]))
    for (const userId of targetUserIds) {
      const email = emailById.get(userId) ?? null
      if (isOptedOut(optOuts.data, email)) optedOutCount++
      else emailTargets.push(email)
    }
  }

  let inAppSuccess = 0
  let inAppFailed = 0
  let emailSuccess = 0
  let emailFailed = 0

  // --- In-App delivery ---
  // An unsubscribe is from email: an in-app message still goes to everyone.
  if (deliveryChannel === 'in_app' || deliveryChannel === 'both') {
    const messageTitle = (step?.message_title as string) || campaign.message_title
    const messageBody = (step?.message_body as string) || campaign.message_body
    const messageType = (step?.message_type as string) || campaign.message_type
    const ctaText = (step?.cta_text as string | null) ?? campaign.cta_text
    const ctaAction = (step?.cta_action as string | null) ?? campaign.cta_action
    const ctaUrl = (step?.cta_url as string | null) ?? campaign.cta_url
    const priority = (step?.priority as string) || campaign.priority
    const expiresAfterDays = (step?.expires_after_days as number) ?? campaign.expires_after_days ?? 7

    const expiresAt = new Date()
    expiresAt.setDate(expiresAt.getDate() + expiresAfterDays)

    for (const userId of targetUserIds) {
      try {
        const { error: insertError } = await supabase
          .from('in_app_messages')
          .insert({
            user_id: userId,
            campaign_id: campaign.id,
            step_id: step_id ?? null,
            message_title: messageTitle,
            message_body: messageBody,
            message_type: messageType,
            cta_text: ctaText,
            cta_action: ctaAction,
            cta_url: ctaUrl,
            priority,
            sent_by: admin.email,
            expires_at: expiresAt.toISOString(),
            status: 'pending',
          })

        if (insertError) {
          inAppFailed++
        } else {
          inAppSuccess++
        }
      } catch {
        inAppFailed++
      }
    }
  }

  // --- Email delivery ---
  if (sendsEmail && templateSlug) {
    for (const email of emailTargets) {
      if (!email) {
        emailFailed++
        continue
      }

      try {
        await sendCampaignEmail({
          to: email,
          step: templateSlug,
          campaignId: campaign.id,
          supabase,
          templateVars: {
            unsubscribe_url: getUnsubscribeUrl(email),
            download_url: `${BASE_URL}/api/download`,
          },
        })
        emailSuccess++
      } catch {
        emailFailed++
      }
    }
  }

  const posthog = getPostHogServerClient()
  posthog?.capture({
    distinctId: admin.id,
    event: 'admin_campaign_sent',
    properties: {
      ...serverDefaultProperties,
      campaign_id: id,
      campaign_title: campaign.title,
      step_id: step_id ?? null,
      delivery_channel: deliveryChannel,
      target_count: targetUserIds.length,
      in_app_success: inAppSuccess,
      in_app_failed: inAppFailed,
      email_success: emailSuccess,
      email_failed: emailFailed,
      skipped_unsubscribed: optedOutCount,
    },
  })

  return NextResponse.json({
    success: inAppSuccess + emailSuccess,
    failed: inAppFailed + emailFailed,
    total: targetUserIds.length,
    // The audience table's result dialog reads a count and its reason.
    skipped: optedOutCount,
    skippedReason: deliveryChannel === 'both' ? 'unsubscribed from email (the in-app message still went)' : 'unsubscribed',
    skippedDetail: { unsubscribed: optedOutCount },
    details: {
      in_app: { success: inAppSuccess, failed: inAppFailed },
      email: { success: emailSuccess, failed: emailFailed },
    },
  })
}
