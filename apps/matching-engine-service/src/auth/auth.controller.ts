import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { RefreshDto } from './dto/refresh.dto';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @ApiOperation({ summary: 'Create a user' })
  @ApiResponse({ status: 201, description: 'accessToken and refreshToken' })
  @ApiResponse({ status: 400, description: 'Bad email or short password' })
  @ApiResponse({ status: 409, description: 'Email is already registered' })
  @Post('register')
  register(@Body() dto: RegisterDto) {
    return this.auth.register(dto);
  }

  @ApiOperation({ summary: 'Log in' })
  @ApiResponse({ status: 201, description: 'accessToken and refreshToken' })
  @ApiResponse({ status: 400, description: 'Bad body' })
  @ApiResponse({ status: 401, description: 'Wrong email or password' })
  @Post('login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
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
