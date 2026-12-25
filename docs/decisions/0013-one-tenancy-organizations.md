# 0013. One tenancy: organizations, sharing tables scoped in the application

- Status: accepted
- Date: 2026-11-04

## Context

Every product forked from this repository keeps rows for many customers. A
row read or written for the wrong customer is a data breach, and a check
forgotten on one route is enough to cause it. The product runs one API, one
worker and one PostgreSQL database.

A second tenancy mode, each person alone in an organization created
silently, costs every product the same work: a branch in the proxy, the
pages, onboarding and Better Auth's limits; tests gated on the mode in every
suite; and every suite run a second time with the mode flipped.

## Decision

One mode: every tenant is an organization, which people create and invite
others into. Tables are shared and scoped in the application. Every read
goes through `scoped()` and every insert through `scopedValues()`; a
statement scoped to a person says so with `unscoped()`, and one across
organizations names a declared reason with `crossTenant()`, which does not
compile without one. The filter sits on the write itself as well as on the
guard before it. A row of another organization answers 404, never 403, so
the API does not confirm it exists. Each operation of the API declares whose
rows it reaches, and the API suite refuses an operation declared to reach an
organization's rows that has no case in its module's cross-organization
isolation test, which sends each request from a second organization and
checks nothing was read or changed.

## Options considered

- **A database or a schema per tenant**: the strongest separation, at the
  cost of a migration run per tenant, a connection pool per tenant, and
  every cross-tenant job — cleanup, erasure, the platform admin's views —
  written against many databases.
- **Shared tables with PostgreSQL row-level security**: the database refuses
  another tenant's rows, but every connection must set the tenant before its
  first statement, a pooled connection that keeps the previous one's setting
  leaks it, and Better Auth's adapter, which owns the membership tables,
  sets no such variable.
- **Shared tables scoped in the application, in two modes** (shared
  organizations, or one per person): a product for individuals starts with
  no work, at the cost of a second run of every suite and of each screen and
  test written for two shapes.
- **Shared tables scoped in the application, organizations alone**: a
  product for individuals shows an organization of one, or hides it in its
  own screens.

## Consequences

- One migration, one pool and one backup serve every tenant, and a job or
  an erasure across organizations is one statement whose reason is named.
- Isolation rests on the application and its tests, not on the database: a
  raw statement that bypasses the helpers is caught only by review and by
  the isolation cases.
- A noisy tenant shares the database with every other.
- Moving a large tenant to a database of its own later means copying its
  rows by `organizationId`, which every table carries.
- Every suite runs once, and every screen, test and limit has one shape.
- A product for individuals adapts its own screens: the data model is the
  same, an organization per person.
