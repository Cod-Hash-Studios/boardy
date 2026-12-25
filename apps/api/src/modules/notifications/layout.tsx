import type { Locale } from "@app/types";
import type { ReactNode } from "react";
import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Section,
  Tailwind,
  Text,
} from "react-email";

interface EmailLayoutProps {
  locale: Locale;
  preview: string;
  title: string;
  footer: string;
  children: ReactNode;
}

/** Shared frame for every transactional email: neutral, text-first, no images. */
export function EmailLayout({ locale, preview, title, footer, children }: EmailLayoutProps) {
  return (
    <Html lang={locale}>
      <Head />
      <Preview>{preview}</Preview>
      <Tailwind>
        {/*
          `lang` on the body as well as on `<html>`: react-email 6.9 renders
          `lang="en"` on `<body>` and its wrapper `<td>` unless told otherwise,
          which screen readers and translation prompts read.
        */}
        <Body lang={locale} className="bg-white font-sans">
          <Container className="mx-auto my-10 max-w-md rounded-lg border border-gray-200 p-8">
            <Heading className="text-xl font-semibold text-gray-900">{title}</Heading>
            {children}
            <Text className="mt-8 text-xs text-gray-400">{footer}</Text>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

export function EmailParagraph({ children }: { children: ReactNode }) {
  return <Text className="mt-2 text-sm text-gray-600">{children}</Text>;
}

export function EmailCode({ code }: { code: string }) {
  return (
    <Section className="mt-6 rounded-md bg-gray-100 p-4 text-center">
      <Text className="m-0 text-3xl font-bold tracking-widest text-gray-900">{code}</Text>
    </Section>
  );
}

export function EmailButton({ href, label }: { href: string; label: string }) {
  return (
    <Section className="mt-6">
      <Button
        href={href}
        className="rounded-md bg-gray-900 px-5 py-3 text-sm font-semibold text-white"
      >
        {label}
      </Button>
      <Text className="mt-3 break-all text-xs text-gray-500">{href}</Text>
    </Section>
  );
}

/** A quiet line that links elsewhere: the person's choices, an unsubscribe. */
export function EmailLink({ href, label }: { href: string; label: string }) {
  return (
    <Text className="mt-4 text-xs text-gray-500">
      <Link href={href} className="text-gray-500 underline">
        {label}
      </Link>
    </Text>
  );
}
