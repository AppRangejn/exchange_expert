import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthLimitService } from './auth-limit.service';
import { AuthService } from './auth.service';
import { AuthController } from './auth.controller';
import { SessionsService } from './sessions.service';
import { TokenKeysService } from './token-keys.service';
import { Session } from '../database/entities/session.entity';
import { User } from '../database/entities/user.entity';
import { JwtStrategy } from './strategies/jwt.strategy';

@Module({
  imports: [
    TypeOrmModule.forFeature([User, Session]),
    PassportModule,
    JwtModule.register({}),
  ],
  controllers: [AuthController],
  providers: [AuthService, AuthLimitService, SessionsService, TokenKeysService, JwtStrategy],
  exports: [JwtStrategy, PassportModule],
})
export class AuthModule {}
