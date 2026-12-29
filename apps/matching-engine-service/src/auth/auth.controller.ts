import { Body, Controller, HttpCode, Ip, Post, UseFilters } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthLimitService } from './auth-limit.service';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';
import { TooManyAttemptsFilter } from './too-many-attempts.filter';

@ApiTags('auth')
@UseFilters(TooManyAttemptsFilter)
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly limit: AuthLimitService,
  ) {}

  @ApiOperation({ summary: 'Create a user' })
  @ApiResponse({ status: 201, description: 'accessToken and refreshToken' })
  @ApiResponse({ status: 400, description: 'Bad email or short password' })
  @ApiResponse({ status: 409, description: 'Email is already registered' })
  @ApiResponse({ status: 429, description: 'Too many accounts from this address, see Retry-After' })
  @Post('register')
  register(@Body() dto: RegisterDto, @Ip() address: string) {
    return this.limit.register(address, () => this.auth.register(dto));
  }

  @ApiOperation({ summary: 'Log in' })
  @ApiResponse({ status: 201, description: 'accessToken and refreshToken' })
  @ApiResponse({ status: 400, description: 'Bad body' })
  @ApiResponse({ status: 401, description: 'Wrong email or password' })
  @ApiResponse({ status: 429, description: 'Too many wrong passwords, see Retry-After' })
  @Post('login')
  login(@Body() dto: LoginDto, @Ip() address: string) {
    return this.limit.login(dto.email, address, () => this.auth.login(dto));
  }

  @ApiOperation({ summary: 'Exchange a refresh token for a new pair' })
  @ApiResponse({ status: 200, description: 'accessToken and refreshToken, the old one stops working' })
  @ApiResponse({ status: 400, description: 'Not a token' })
  @ApiResponse({ status: 401, description: 'Expired, used before or logged out' })
  @Post('refresh')
  @HttpCode(200)
  refresh(@Body() dto: RefreshDto) {
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiOperation({ summary: 'Log out: the refresh token stops working' })
  @ApiResponse({ status: 204, description: 'Done' })
  @ApiResponse({ status: 401, description: 'Bad or expired token' })
  @Post('logout')
  @HttpCode(204)
  logout(@Body() dto: RefreshDto) {
    return this.auth.logout(dto.refreshToken);
  }
}
