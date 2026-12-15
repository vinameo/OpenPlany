import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';
import type { AgentPatRevokeReason } from '@repo/contracts';

/**
 * One Agent Personal Access Token row (`personal_access_tokens`). Only the
 * 15-char `tokenPrefix` and the SHA-256 `tokenHash` are persisted — the raw
 * `op_pat_` secret exists solely in the `201 Created` response.
 */
@Entity({ name: 'personal_access_tokens' })
export class PersonalAccessToken {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'agent_user_id', type: 'uuid' })
  agentUserId: string;

  @Column({ name: 'owner_user_id', type: 'uuid' })
  ownerUserId: string;

  @Column({ type: 'varchar', length: 100 })
  name: string;

  @Column({ name: 'token_prefix', type: 'varchar', length: 15 })
  tokenPrefix: string;

  @Column({ name: 'token_hash', type: 'char', length: 64 })
  tokenHash: string;

  @Column({ name: 'expires_at', type: 'timestamptz' })
  expiresAt: Date;

  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  @Column({
    name: 'last_used_ip',
    type: 'varchar',
    length: 45,
    nullable: true,
  })
  lastUsedIp: string | null;

  @Column({ name: 'revoked_at', type: 'timestamptz', nullable: true })
  revokedAt: Date | null;

  @Column({ name: 'revoked_by_id', type: 'uuid', nullable: true })
  revokedById: string | null;

  @Column({
    name: 'revoke_reason',
    type: 'varchar',
    length: 32,
    nullable: true,
  })
  revokeReason: AgentPatRevokeReason | null;

  @Column({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
