import { describe, expect, it } from 'vitest';
import {
  LEXICON_NSIDS,
  normalizeSubjectUrl,
  validateByNsid,
  validateRecord,
} from '../src/lexicons/index.js';

const NOW = '2026-12-20T12:00:00Z';

describe('ATProto Lexicon v1 acceptance (given/when/then)', () => {
  it('given a user submits a review with an unnormalized GitHub URL, when normalized and validated against review, then it passes', () => {
    const subjectUrl = normalizeSubjectUrl('http://GitHub.com/ScottKirvan/Awesome-Unreal.git/');
    const result = validateRecord('review', {
      $type: LEXICON_NSIDS.review,
      subjectUrl,
      rating: 5,
      title: 'Rock-solid GAS utilities',
      body: 'Compiled cleanly on UE 5.7.',
      compatibility: {
        ueVersion: '5.7',
        status: 'works',
        platform: 'Win64',
        notes: 'Tested in packaged Shipping build.',
      },
      createdAt: NOW,
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.subjectUrl).toBe('https://github.com/scottkirvan/awesome-unreal');
    }
  });

  it('given a reviewer submits a codeReview attestation with flags, when validated, then it passes', () => {
    const result = validateRecord('codeReview', {
      subjectUrl: normalizeSubjectUrl('https://github.com/Foo/Bar'),
      commitSha: 'a1b2c3d4e5f6',
      releaseTag: 'v1.4.0',
      verdict: 'caution',
      flags: ['network-calls', 'runtime-module'],
      summary: 'Clean C++ module; makes outbound HTTPS telemetry calls when enabled.',
      createdAt: NOW,
    });

    expect(result.ok).toBe(true);
  });

  it('given a user curates a Project Stack, when validated against stack, then it passes', () => {
    const result = validateRecord('stack', {
      name: 'Multiplayer Action RPG Starter',
      description: 'Core GAS, replication, and profiling plugins for UE 5.8.',
      targetUeVersion: '5.8',
      items: [
        {
          subjectUrl: normalizeSubjectUrl('https://github.com/Foo/GASCompanion/'),
          note: 'Base ability system setup',
        },
        {
          subjectUrl: normalizeSubjectUrl('https://github.com/Bar/NetProfiler.git'),
        },
      ],
      createdAt: NOW,
    });

    expect(result.ok).toBe(true);
  });

  it('given a user saves an Engine Profile (singleton) with social links, when validated against profile, then it passes—including an empty minimal profile', () => {
    expect(validateRecord('profile', {}).ok).toBe(true);

    const full = validateRecord('profile', {
      profileSource: 'github',
      displayName: 'Scott Kirvan',
      bio: 'Unreal Engine tools developer.',
      avatarUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
      websiteUrl: 'https://awesomeunreal.org',
      links: [
        { platform: 'github', label: 'GitHub', url: 'https://github.com/ScottKirvan' },
        { platform: 'mobygames', url: 'https://www.mobygames.com/person/1/example/' },
      ],
      ueVersion: '5.8',
      platforms: ['Win64', 'Linux'],
      allowedLicenses: ['MIT', 'Apache-2.0'],
      updatedAt: NOW,
    });
    expect(full.ok).toBe(true);
  });

  it('given a user watches a listing, when validated against watch, then it passes', () => {
    const result = validateRecord('watch', {
      subjectUrl: normalizeSubjectUrl('https://github.com/Foo/Bar'),
      createdAt: NOW,
    });
    expect(result.ok).toBe(true);
  });

  it('given a user saves a custom search feed, when validated against feed, then it passes', () => {
    const result = validateRecord('feed', {
      name: 'MIT Runtime Networking',
      description: 'High-rated MIT runtime networking plugins for UE 5.7+.',
      query: {
        q: 'replication',
        categories: ['Networking', 'Gameplay'],
        ueVersions: ['5.7', '5.8'],
        licenses: ['MIT'],
        moduleType: 'runtime',
        minRating: 4,
      },
      createdAt: NOW,
    });
    expect(result.ok).toBe(true);
  });

  it('given a verified author updates listing metadata, when validated against authorMeta, then it passes', () => {
    const result = validateRecord('authorMeta', {
      subjectUrl: normalizeSubjectUrl('https://github.com/Foo/Bar'),
      tagline: 'Zero-allocation gameplay ability helpers',
      docsUrl: 'https://foo.github.io/bar/',
      ueVersions: ['5.6', '5.7', '5.8'],
      media: [
        {
          url: 'https://raw.githubusercontent.com/Foo/Bar/main/docs/preview.webp',
          alt: 'In-editor ability debugger screenshot',
        },
      ],
      updatedAt: NOW,
    });
    expect(result.ok).toBe(true);
  });

  it('given a Jetstream event with a custom configured namespace, when validated via validateByNsid, then it enforces the configured namespace', () => {
    const customNs = 'com.awesomeunreal.prod';
    const okResult = validateByNsid(
      `${customNs}.watch`,
      {
        $type: `${customNs}.watch`,
        subjectUrl: 'https://github.com/foo/bar',
        createdAt: NOW,
      },
      customNs,
    );
    expect(okResult.ok).toBe(true);

    const mismatch = validateByNsid(
      'org.awesomeunreal.watch',
      {
        subjectUrl: 'https://github.com/foo/bar',
        createdAt: NOW,
      },
      customNs,
    );
    expect(mismatch.ok).toBe(false);
  });
});
