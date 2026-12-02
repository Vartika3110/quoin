import type { Metadata } from "next";
import { Clause, LegalPage } from "../legal-ui";
import { COMPANY, POLICY } from "@/lib/company";
import { env } from "@/lib/env";

/**
 * Whether this deployment actually measures anything.
 *
 * The privacy policy is the one page that must not describe a system
 * other than the one running. With no container configured there is no
 * tag, no cookie and no request to Google, and claiming otherwise would
 * be a false disclosure in the direction people notice least.
 */
const MEASUREMENT_ON = Boolean(env.GTM_CONTAINER_ID);

export const metadata: Metadata = {
  title: "Privacy policy — Quoin",
  description: "What Quoin collects, why, and what it never does with it.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="2026-11-22"
      intro={
        <p>
          This describes what Quoin collects when you browse, order or book a
          service, why each thing is collected, and how long it is kept.
        </p>
      }
    >
      <Clause heading="Who we are">
        {/* The entity disclosure, and the only page that carries the
            registered address in full. A GSTIN is printed when there is
            one; the sentence has to end cleanly when there is not, which
            is why it is composed rather than interpolated inline — a
            trailing ", GSTIN ." is exactly the kind of thing that ships. */}
        <p>
          Quoin is operated by {COMPANY.legalName}, registered at{" "}
          {COMPANY.registeredAddress}
          {COMPANY.gstin ? `, GSTIN ${COMPANY.gstin}` : ""}.
        </p>
      </Clause>

      <Clause heading="What we collect">
        <p>
          <strong>Your phone number</strong>, to sign you in and to reach you
          about an order. Sign-in is a one-time code — there is no password.
        </p>
        <p>
          <strong>Your name and email</strong>, when you sign in with Google,
          from your Google account.
        </p>
        <p>
          <strong>Delivery addresses</strong>, including a recipient name and
          number where you give one, so an order can reach a site rather than
          only a home.
        </p>
        <p>
          <strong>Orders, bookings and projects</strong> — what you bought,
          what it cost, and what state it is in.
        </p>
        <p>
          <strong>Files you upload</strong> — a parcha, a drawing, a photograph
          of a room. These are stored in a private bucket and are served only
          through short-lived signed links.
        </p>
      </Clause>

      <Clause heading="What we do not do">
        <p>
          We do not sell your data, and we do not share it for advertising. We
          do not store card numbers: online payments are handled by the payment
          gateway and the card details never reach Quoin&rsquo;s servers.
        </p>
      </Clause>

      {/* Written only when a container is actually configured.
          `GTM_CONTAINER_ID` unset means no tag, no cookie and no request
          to Google — and a policy that described measurement which is
          not happening would be as wrong as one that stayed silent about
          measurement that is. The clause and the recipient sentence
          above it switch on the same value, so the two cannot disagree. */}
      {MEASUREMENT_ON ? (
        <Clause heading="Cookies and measurement">
          <p>
            We use Google Analytics, through Google Tag Manager, to count
            how the site is used &mdash; which pages are opened, which
            products are viewed, and how far an order gets between the cart
            and a completed payment. It sets cookies in your browser to
            recognise a return visit.
          </p>
          <p>
            What is sent is deliberately narrow. Quoin&rsquo;s own events
            carry references, slugs, counts and amounts: never your name,
            your phone number, your email, your address, or anything you
            typed into a form. We do not send Google a customer identity and
            we have not enabled its advertising features, which is what
            keeps the sentence above &mdash; that we do not share your data
            for advertising &mdash; true.
          </p>
          <p>
            Your browser&rsquo;s own controls block these cookies if you
            prefer, and the site works normally without them.
          </p>
        </Clause>
      ) : null}

      <Clause heading="Who else sees it">
        {/* This named "our SMS provider" until it was audited, and there
            is no SMS provider — MSG91 was removed and a sign-in code now
            goes over WhatsApp, which means the recipient of a customer's
            phone number is Meta. Naming the wrong processor is not a
            wording slip: the whole point of the clause is to tell people
            which companies receive their data, and somebody deciding
            whether to hand over a number deserves the real answer.

            If delivery moves again, this sentence moves with it. */}
        <p>
          Our payment gateway, for the amount and the reference of a
          transaction. Meta, when a one-time sign-in code is sent to your
          number over WhatsApp.{" "}
          {MEASUREMENT_ON
            ? "Google, which receives the measurement described below. "
            : null}
          Our hosting, database and storage providers, who hold the data on
          our behalf. Nobody else.
        </p>
      </Clause>

      <Clause heading="How long we keep it">
        <p>
          {/* "covers what ... require" rather than "as tax law
              requires": the second asserts that the law names this
              period, and which law applies to this entity is still
              with its accountant. Eight years satisfies both candidate
              rules, so this sentence is true either way. */}
          Orders and invoices are kept for {POLICY.dataRetention}, which
          covers what tax and accounting rules require. Everything else is
          deleted when you delete your account.
        </p>
      </Clause>

      <Clause heading="Your rights">
        <p>
          You can ask for a copy of your data, ask us to correct it, or ask us
          to delete your account and everything in it. Write to{" "}
          {POLICY.privacyEmail} and we will answer within{" "}
          {`${POLICY.privacyResponseDays} days`}.
        </p>
      </Clause>
    </LegalPage>
  );
}
