import { describe, expect, it } from 'vitest';
import { decisionProgress, petitionMetaRows, petitionsStatus, petitionTitle } from '../src/lib/adminPetitionsPanel.js';
import type { AdminPetitionEntry } from '../src/lib/maintainerControls.js';

const PETITION: AdminPetitionEntry = {
  id: 'pet-1',
  itemId: 'someone-rope-abc123',
  type: 'org_claim',
  githubOrgId: null,
  replacementRepoUrl: null,
  requesterDid: 'did:plc:req1',
  requesterHandle: '@req.example.com',
  requesterDisplayName: null,
  requesterGitHubLogin: 'reqgh',
  status: 'pending',
  resolvedByDid: null,
};

describe('given a pending petition', () => {
  it('then it is titled by its type and listing', () => {
    expect(petitionTitle(PETITION)).toBe('org_claim · someone-rope-abc123');
  });

  it('then its details list only what is known, with handles and GitHub logins given one @', () => {
    expect(petitionMetaRows(PETITION)).toEqual([
      ['Listing ID', 'someone-rope-abc123'],
      ['Requester Handle', '@req.example.com'],
      ['Requester DID', 'did:plc:req1'],
      ['GitHub Login', '@reqgh'],
    ]);
    expect(
      petitionMetaRows({
        ...PETITION,
        type: 'replacement_repo',
        requesterHandle: 'plain.example.com',
        requesterGitHubLogin: null,
        githubOrgId: '4242',
        replacementRepoUrl: 'https://github.com/someone/new',
      }),
    ).toEqual([
      ['Listing ID', 'someone-rope-abc123'],
      ['Requester Handle', '@plain.example.com'],
      ['Requester DID', 'did:plc:req1'],
      ['GitHub Org ID', '4242'],
      ['Replacement Repo', 'https://github.com/someone/new'],
    ]);
  });

  it('when a decision is being saved, then the row says which', () => {
    expect(decisionProgress('approved')).toBe('Approving…');
    expect(decisionProgress('denied')).toBe('Denying…');
  });
});

describe('given the pending petitions left', () => {
  it('then the status counts them, or says there are none', () => {
    expect(petitionsStatus(0)).toBe('No pending petitions.');
    expect(petitionsStatus(3)).toBe('Showing 3 pending petition(s).');
  });
});
