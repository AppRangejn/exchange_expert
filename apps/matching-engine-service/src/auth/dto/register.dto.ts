import { ApiProperty } from '@nestjs/swagger';
import { IsByteLength, IsEmail, MinLength } from 'class-validator';
import { NormalizeEmail } from './normalize-email';

export class RegisterDto {
  @ApiProperty({ example: 'alice@example.com' })
  @NormalizeEmail()
  @IsEmail()
  email: string;

  @ApiProperty({ example: 'password123', minLength: 8 })
  @MinLength(8)
  // bcrypt reads only the first 72 bytes, the rest would be silently ignored
  @IsByteLength(0, 72)
  password: string;
}
