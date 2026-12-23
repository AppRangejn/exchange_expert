import { Body, Controller, Post } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthService } from './auth.service';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';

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
}
